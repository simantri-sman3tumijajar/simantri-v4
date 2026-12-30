// Cloudflare Pages Functions: Edge & D1 Mobile Scanner Sync API (/api/mobile-sync/*)
// Supports 12-hour reload-proof sessions over 4G/Hotspot/Wi-Fi with cross-isolate D1 signaling & atomic image queue.

interface Env {
  DB?: any;
}

interface MobileSessionRecord {
  room_id: string;
  guru_id: string;
  exam_id: string;
  status: string;
  device_info: string;
  disconnect_message: string;
  pending_images: string[];
  total_images_received: number;
  created_at: number;
  last_ping_laptop: number;
  last_ping_mobile: number;
  expires_at: number;
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours (legacy WebRTC scanner)
const ANDROID_SESSION_TTL_MS = 60 * 60 * 1000; // 60 minutes (Android photo transfer)
const SIGNAL_TTL_MS = 3 * 60 * 1000; // 3 minutes
const MAX_UPLOAD_BODY_BYTES = 3 * 1024 * 1024; // 3 MB JSON limit (supports crisp 1600-2000px JPEG q=0.85-0.90)
const UPLOAD_RATE_LIMIT_MAX = 40; // max 40 uploads / minute per roomCode
const UPLOAD_RATE_WINDOW_MS = 60 * 1000;
const SHORT_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

type MobilePhotoTargetMode = 'ljk' | 'vision' | 'auto';
type MobilePhotoStatus = 'pending' | 'processing' | 'processed' | 'error';

interface AndroidPhotoUploadRecord {
  id: string;
  photoId: string;
  sessionId: string;
  roomCode: string;
  teacherId: string;
  teacherName: string;
  title: string;
  targetMode: MobilePhotoTargetMode;
  status: MobilePhotoStatus;
  note?: string;
  imageDataUrl: string;
  uploadedAt: number;
  receivedAt: number;
  processedAt?: number;
  expiresAt: number;
}

const API_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, Cache-Control, Pragma, X-Requested-With',
};

// In-memory fallback maps per Worker isolate when D1 is absent
const memorySessions = new Map<string, MobileSessionRecord>();
const memoryImages = new Map<string, Array<{ id: number; data: string }>>();
const memoryAndroidUploads = new Map<string, AndroidPhotoUploadRecord[]>();
const uploadRateBuckets = new Map<string, number[]>();
const memorySignals = new Map<
  string,
  {
    seq: number;
    items: Array<{ id: number; from: 'laptop' | 'mobile'; type: string; payload: any; createdAt: number }>;
  }
>();
let memoryImageSeq = 0;
let tablesInitialized = false;

function normalizeRoomCode(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 12);
}

function generateShortRoomCode(len = 6): string {
  let code = '';
  for (let i = 0; i < len; i++) {
    code += SHORT_CODE_CHARS[Math.floor(Math.random() * SHORT_CODE_CHARS.length)];
  }
  return code;
}

function isUploadRateLimited(roomCode: string, now: number): boolean {
  const prev = (uploadRateBuckets.get(roomCode) || []).filter((ts) => now - ts < UPLOAD_RATE_WINDOW_MS);
  if (prev.length >= UPLOAD_RATE_LIMIT_MAX) {
    uploadRateBuckets.set(roomCode, prev);
    return true;
  }
  prev.push(now);
  uploadRateBuckets.set(roomCode, prev);
  return false;
}

function normalizeTargetMode(raw: unknown): MobilePhotoTargetMode {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'ljk' || s === 'asas') return 'ljk';
  if (s === 'vision' || s === 'asts' || s === 'essay') return 'vision';
  return 'auto';
}

function normalizePhotoStatus(raw: unknown): MobilePhotoStatus {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'processing') return 'processing';
  if (s === 'processed' || s === 'done') return 'processed';
  if (s === 'error' || s === 'failed') return 'error';
  return 'pending';
}

function isValidImageDataUrl(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  return (
    trimmed.startsWith('data:image/jpeg;base64,') ||
    trimmed.startsWith('data:image/png;base64,') ||
    trimmed.startsWith('data:image/webp;base64,')
  );
}

function jsonResponse(payload: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: API_HEADERS,
  });
}

async function ensureTables(db: any): Promise<boolean> {
  if (!db) return false;
  if (tablesInitialized) return true;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS mobile_scanner_sessions (
          room_id TEXT PRIMARY KEY,
          guru_id TEXT,
          exam_id TEXT,
          status TEXT NOT NULL DEFAULT 'waiting',
          device_info TEXT,
          disconnect_message TEXT,
          pending_images TEXT DEFAULT '[]',
          total_images_received INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          last_ping_laptop INTEGER NOT NULL DEFAULT 0,
          last_ping_mobile INTEGER NOT NULL DEFAULT 0,
          expires_at INTEGER NOT NULL
        )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS mobile_scanner_signals (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          room_id TEXT NOT NULL,
          sender TEXT NOT NULL,
          type TEXT NOT NULL,
          payload TEXT,
          created_at INTEGER NOT NULL
        )`
      )
      .run();

    await db
      .prepare('CREATE INDEX IF NOT EXISTS idx_mobile_signals_room_id ON mobile_scanner_signals (room_id, id)')
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS mobile_scanner_images (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          room_id TEXT NOT NULL,
          image_data TEXT NOT NULL,
          created_at INTEGER NOT NULL
        )`
      )
      .run();

    await db
      .prepare('CREATE INDEX IF NOT EXISTS idx_mobile_images_room_id ON mobile_scanner_images (room_id, id)')
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS mobile_sync_uploads (
          id TEXT PRIMARY KEY,
          photo_id TEXT,
          room_code TEXT NOT NULL,
          teacher_id TEXT,
          teacher_name TEXT,
          title TEXT,
          target_mode TEXT DEFAULT 'auto',
          status TEXT DEFAULT 'pending',
          note TEXT,
          image_data_url TEXT NOT NULL,
          uploaded_at INTEGER NOT NULL,
          received_at INTEGER NOT NULL,
          processed_at INTEGER,
          expires_at INTEGER NOT NULL
        )`
      )
      .run();

    // Non-destructive column upgrades for existing D1 databases
    for (const ddl of [
      `ALTER TABLE mobile_sync_uploads ADD COLUMN photo_id TEXT`,
      `ALTER TABLE mobile_sync_uploads ADD COLUMN target_mode TEXT DEFAULT 'auto'`,
      `ALTER TABLE mobile_sync_uploads ADD COLUMN status TEXT DEFAULT 'pending'`,
      `ALTER TABLE mobile_sync_uploads ADD COLUMN note TEXT`,
      `ALTER TABLE mobile_sync_uploads ADD COLUMN processed_at INTEGER`,
    ]) {
      try {
        await db.prepare(ddl).run();
      } catch {
        // Column already exists
      }
    }

    await db
      .prepare('CREATE INDEX IF NOT EXISTS idx_mobile_sync_uploads_room ON mobile_sync_uploads (room_code, received_at)')
      .run();

    tablesInitialized = true;
    return true;
  } catch {
    return false;
  }
}

function createDefaultSession(roomId: string, now: number, guruId = '', examId = ''): MobileSessionRecord {
  return {
    room_id: roomId,
    guru_id: guruId,
    exam_id: examId,
    status: 'waiting',
    device_info: '',
    disconnect_message: '',
    pending_images: [],
    total_images_received: 0,
    created_at: now,
    last_ping_laptop: now,
    last_ping_mobile: 0,
    expires_at: now + SESSION_TTL_MS,
  };
}

function rowToSession(row: any, now: number): MobileSessionRecord {
  let pending: string[] = [];
  try {
    const parsed = JSON.parse(row.pending_images || '[]');
    if (Array.isArray(parsed)) pending = parsed;
  } catch {
    pending = [];
  }
  return {
    room_id: String(row.room_id),
    guru_id: String(row.guru_id || ''),
    exam_id: String(row.exam_id || ''),
    status: String(row.status || 'waiting'),
    device_info: String(row.device_info || ''),
    disconnect_message: String(row.disconnect_message || ''),
    pending_images: pending,
    total_images_received: Number(row.total_images_received) || 0,
    created_at: Number(row.created_at) || now,
    last_ping_laptop: Number(row.last_ping_laptop) || now,
    last_ping_mobile: Number(row.last_ping_mobile) || 0,
    expires_at: Number(row.expires_at) || now + SESSION_TTL_MS,
  };
}

async function getSession(db: any, roomId: string): Promise<MobileSessionRecord | null> {
  const now = Date.now();
  if (db) {
    try {
      await ensureTables(db);
      const row = await db
        .prepare('SELECT * FROM mobile_scanner_sessions WHERE room_id = ?')
        .bind(roomId)
        .first();
      if (row) {
        const rec = rowToSession(row, now);
        memorySessions.set(roomId, rec);
        return rec;
      }
    } catch {
      // Fallback to memorySessions below
    }
  }
  return memorySessions.get(roomId) || null;
}

async function upsertInitialSession(db: any, record: MobileSessionRecord): Promise<void> {
  memorySessions.set(record.room_id, record);
  if (!db) return;
  try {
    await ensureTables(db);
    await db
      .prepare(
        `INSERT INTO mobile_scanner_sessions (
          room_id, guru_id, exam_id, status, device_info, disconnect_message,
          pending_images, total_images_received, created_at, last_ping_laptop, last_ping_mobile, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(room_id) DO NOTHING`
      )
      .bind(
        record.room_id,
        record.guru_id,
        record.exam_id,
        record.status,
        record.device_info,
        record.disconnect_message,
        JSON.stringify(record.pending_images || []),
        record.total_images_received,
        record.created_at,
        record.last_ping_laptop,
        record.last_ping_mobile,
        record.expires_at
      )
      .run();
  } catch {
    // Kept safely in memorySessions
  }
}

async function countPendingImages(db: any, roomId: string, legacyPendingCount: number): Promise<number> {
  const memCount = (memoryImages.get(roomId) || []).length;
  let d1Count = 0;
  if (db) {
    try {
      await ensureTables(db);
      const row = await db
        .prepare('SELECT COUNT(*) AS cnt FROM mobile_scanner_images WHERE room_id = ?')
        .bind(roomId)
        .first();
      d1Count = Number(row?.cnt) || 0;
    } catch {
      d1Count = 0;
    }
  }
  return d1Count + memCount + legacyPendingCount;
}

function resolvePathSegments(request: Request, params: { path?: string[] | string }): string[] {
  if (Array.isArray(params?.path) && params.path.length > 0) {
    return params.path.filter(Boolean);
  }
  if (typeof params?.path === 'string' && params.path.trim().length > 0) {
    return params.path.split('/').filter(Boolean);
  }
  try {
    const pathname = new URL(request.url).pathname;
    const stripped = pathname.replace(/^\/api\/mobile-sync\/?/, '');
    return stripped ? stripped.split('/').filter(Boolean) : [];
  } catch {
    return [];
  }
}

export async function onRequest(context: {
  request: Request;
  params: { path?: string[] | string };
  env: Env;
}) {
  const { request, params, env } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: API_HEADERS });
  }

  const segments = resolvePathSegments(request, params);
  const joined = segments.join('/');
  const now = Date.now();
  const db = env?.DB;

  let body: any = {};
  let rawBodySize = 0;
  let invalidJson = false;
  if (request.method === 'POST' || request.method === 'PUT') {
    const contentLenHeader = Number(request.headers.get('content-length') || 0);
    if (joined === 'upload' && contentLenHeader > MAX_UPLOAD_BODY_BYTES) {
      return jsonResponse(
        {
          ok: false,
          success: false,
          error: 'PAYLOAD_TOO_LARGE',
          message: 'Ukuran foto terlalu besar. Maksimal 3 MB JSON per unggahan.',
        },
        413
      );
    }
    try {
      const rawText = await request.text();
      rawBodySize = rawText.length;
      if (joined === 'upload' && rawBodySize > MAX_UPLOAD_BODY_BYTES) {
        return jsonResponse(
          {
            ok: false,
            success: false,
            error: 'PAYLOAD_TOO_LARGE',
            message: 'Ukuran foto terlalu besar. Maksimal 3 MB JSON per unggahan.',
          },
          413
        );
      }
      body = rawText ? JSON.parse(rawText) : {};
    } catch {
      invalidJson = true;
      body = {};
    }
  }

  // Android v2.1.0: POST /api/mobile-sync/session — Create or activate a short 6-char roomCode session (TTL 60 min)
  if (joined === 'session' && request.method === 'POST') {
    const requested = normalizeRoomCode(body?.roomCode || body?.roomId);
    const roomCode = requested || generateShortRoomCode(6);
    const expiresAt = now + ANDROID_SESSION_TTL_MS;
    const guruId = String(body?.teacherId || body?.guruId || '').trim().slice(0, 120);
    const session: MobileSessionRecord = {
      room_id: roomCode,
      guru_id: guruId,
      exam_id: String(body?.module || body?.examId || 'android_photo_sync').slice(0, 120),
      status: 'waiting',
      device_info: '',
      disconnect_message: '',
      pending_images: [],
      total_images_received: 0,
      created_at: now,
      last_ping_laptop: now,
      last_ping_mobile: 0,
      expires_at: expiresAt,
    };

    memorySessions.set(roomCode, session);
    if (!memoryAndroidUploads.has(roomCode)) {
      memoryAndroidUploads.set(roomCode, []);
    }

    if (db) {
      try {
        await ensureTables(db);
        // Lightweight opportunistic cleanup of expired sessions & uploads
        await db.prepare('DELETE FROM mobile_sync_uploads WHERE expires_at < ?').bind(now).run();
        await db
          .prepare(
            `INSERT INTO mobile_scanner_sessions (
              room_id, guru_id, exam_id, status, device_info, disconnect_message,
              pending_images, total_images_received, created_at, last_ping_laptop, last_ping_mobile, expires_at
            ) VALUES (?, ?, ?, 'waiting', '', '', '[]', 0, ?, ?, 0, ?)
            ON CONFLICT(room_id) DO UPDATE SET
              status = 'waiting',
              disconnect_message = '',
              guru_id = CASE WHEN excluded.guru_id != '' THEN excluded.guru_id ELSE mobile_scanner_sessions.guru_id END,
              last_ping_laptop = excluded.last_ping_laptop,
              expires_at = excluded.expires_at`
          )
          .bind(roomCode, guruId, session.exam_id, now, now, expiresAt)
          .run();
      } catch {}
    }

    return jsonResponse({
      ok: true,
      success: true,
      roomCode,
      roomId: roomCode,
      status: 'waiting',
      expiresAt,
      ttlSeconds: Math.floor(ANDROID_SESSION_TTL_MS / 1000),
      message: 'Sesi penerimaan foto dari HP aktif.',
    });
  }

  // Android v2.1.0: POST /api/mobile-sync/upload — Receive document photo from Android SiMantri v2.1.0
  if (joined === 'upload' && request.method === 'POST') {
    if (invalidJson) {
      return jsonResponse(
        { ok: false, success: false, error: 'INVALID_JSON', message: 'Format JSON tidak valid.' },
        400
      );
    }

    const roomCode = normalizeRoomCode(body?.roomCode || body?.roomId);
    if (!roomCode) {
      return jsonResponse(
        { ok: false, success: false, error: 'INVALID_ROOM_CODE', message: 'roomCode atau roomId wajib diisi.' },
        400
      );
    }

    if (isUploadRateLimited(roomCode, now)) {
      return jsonResponse(
        {
          ok: false,
          success: false,
          error: 'RATE_LIMITED',
          message: 'Terlalu banyak unggahan dalam 1 menit untuk kode ruang ini. Tunggu sebentar lalu coba lagi.',
        },
        429
      );
    }

    const rawImageField = body?.imageDataUrl || body?.imageData || body?.imageUrl;
    if (!isValidImageDataUrl(rawImageField)) {
      return jsonResponse(
        {
          ok: false,
          success: false,
          error: 'INVALID_IMAGE_FORMAT',
          message: 'imageDataUrl wajib diawali data:image/jpeg;base64, atau data:image/png;base64,.',
        },
        400
      );
    }

    const session = await getSession(db, roomCode);
    if (!session || session.status === 'closed' || (session.expires_at && session.expires_at < now)) {
      return jsonResponse(
        {
          ok: false,
          success: false,
          error: 'ROOM_NOT_FOUND',
          message: 'Kode sesi belum aktif atau sudah kedaluwarsa.',
        },
        404
      );
    }

    const requestedPhotoId = String(body?.photoId || body?.id || '').trim().slice(0, 120);
    const uploadId = requestedPhotoId || `scan-${now}-${Math.random().toString(36).slice(2, 7)}`;
    const photoId = requestedPhotoId || uploadId;
    const teacherId = String(body?.teacherId || '').trim().slice(0, 120);
    const teacherName = String(body?.teacherName || 'Guru SiMantri').trim().slice(0, 160);
    const title = String(body?.title || 'Dokumen / Lembar Jawaban').trim().slice(0, 180);
    const targetMode = normalizeTargetMode(body?.targetMode || body?.mode || session.exam_id);
    const status: MobilePhotoStatus = normalizePhotoStatus(body?.status);
    const imageDataUrl = String(rawImageField).trim();
    const uploadedAt = Number(body?.uploadedAt || body?.timestamp) || now;
    const expiresAt = Math.max(session.expires_at || 0, now + ANDROID_SESSION_TTL_MS);

    // Idempotency guard: if same photoId already exists in this room, return success without duplicating
    const existingMem = (memoryAndroidUploads.get(roomCode) || []).find(
      (u) => u.id === uploadId || u.photoId === photoId
    );
    if (existingMem) {
      return jsonResponse({
        ok: true,
        success: true,
        duplicate: true,
        id: existingMem.id,
        photoId: existingMem.photoId,
        roomCode,
        sessionId: roomCode,
        targetMode: existingMem.targetMode,
        status: existingMem.status,
        receivedAt: existingMem.receivedAt,
        message: 'Dokumen sudah diterima sebelumnya di sesi laptop.',
      });
    }

    const record: AndroidPhotoUploadRecord = {
      id: uploadId,
      photoId,
      sessionId: roomCode,
      roomCode,
      teacherId,
      teacherName,
      title,
      targetMode,
      status,
      imageDataUrl,
      uploadedAt,
      receivedAt: now,
      expiresAt,
    };

    let persistedD1 = false;
    if (db) {
      try {
        await ensureTables(db);
        await db.batch([
          db
            .prepare(
              `INSERT OR IGNORE INTO mobile_sync_uploads
               (id, photo_id, room_code, teacher_id, teacher_name, title, target_mode, status, note, image_data_url, uploaded_at, received_at, processed_at, expires_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, ?)`
            )
            .bind(uploadId, photoId, roomCode, teacherId, teacherName, title, targetMode, status, imageDataUrl, uploadedAt, now, expiresAt),
          db
            .prepare(
              `UPDATE mobile_scanner_sessions
               SET status = 'connected', last_ping_mobile = ?, expires_at = ?, total_images_received = total_images_received + 1
               WHERE room_id = ?`
            )
            .bind(now, expiresAt, roomCode),
        ]);
        persistedD1 = true;

        // Emit lightweight SSE notification event via sync_delta_log (NO base64 image in SSE frame)
        try {
          const metaRow = await db.prepare('SELECT version FROM app_state_meta WHERE key = ?').bind('master').first();
          const curVer = Number(metaRow?.version) || 1;
          const nowIso = new Date(now).toISOString();
          const txId = `tx_scan_${now}_${Math.random().toString(36).slice(2, 6)}`;
          const notifPatch = JSON.stringify({
            roomCode,
            sessionId: roomCode,
            uploadId,
            photoId,
            targetMode,
            status,
            teacherId,
            teacherName,
            title,
            uploadedAt,
            receivedAt: now,
          });
          await db.batch([
            db
              .prepare(
                `INSERT OR IGNORE INTO sync_delta_log
                 (tx_id, slice, entity_id, action, patch_data, field_timestamps, device_id, tab_id, version, updated_at_ms, updated_at)
                 VALUES (?, 'mobile_sync_uploaded', ?, 'PATCH', ?, NULL, 'mobile_bridge', 'mobile', ?, ?, ?)`
              )
              .bind(txId, roomCode, notifPatch, curVer, now, nowIso),
            db
              .prepare(
                `INSERT INTO app_state_meta (key, version, last_updated)
                 VALUES ('master', ?, ?)
                 ON CONFLICT(key) DO UPDATE SET last_updated = excluded.last_updated`
              )
              .bind(curVer, nowIso),
          ]);
        } catch {}
      } catch {
        persistedD1 = false;
      }
    }

    if (!persistedD1) {
      const list = (memoryAndroidUploads.get(roomCode) || []).filter((u) => u.expiresAt >= now);
      list.unshift(record);
      memoryAndroidUploads.set(roomCode, list.slice(0, 80));
    }

    session.status = 'connected';
    session.last_ping_mobile = now;
    session.expires_at = expiresAt;
    session.total_images_received = (session.total_images_received || 0) + 1;
    memorySessions.set(roomCode, session);

    return jsonResponse({
      ok: true,
      success: true,
      id: uploadId,
      photoId,
      roomCode,
      sessionId: roomCode,
      targetMode,
      status,
      receivedAt: now,
      message: 'Dokumen diterima di sesi laptop.',
    });
  }

  // Android v2.1.0: GET /api/mobile-sync/session/:roomCode — Retrieve session metadata & received photos
  if (segments[0] === 'session' && segments.length === 2 && segments[1] !== 'list' && request.method === 'GET') {
    const roomCode = normalizeRoomCode(decodeURIComponent(segments[1] || ''));
    if (!roomCode) {
      return jsonResponse({ ok: false, success: false, error: 'INVALID_ROOM_CODE', message: 'Kode ruang tidak valid.' }, 400);
    }

    const session = await getSession(db, roomCode);
    if (!session || session.status === 'closed' || (session.expires_at && session.expires_at < now)) {
      return jsonResponse(
        { ok: false, success: false, error: 'ROOM_NOT_FOUND', message: 'Kode sesi belum aktif atau sudah kedaluwarsa.' },
        404
      );
    }

    let uploads: AndroidPhotoUploadRecord[] = [];
    if (db) {
      try {
        await ensureTables(db);
        await db.prepare('DELETE FROM mobile_sync_uploads WHERE expires_at < ?').bind(now).run();
        const res = await db
          .prepare(
            `SELECT id, photo_id, room_code, teacher_id, teacher_name, title, target_mode, status, note, image_data_url, uploaded_at, received_at, processed_at, expires_at
             FROM mobile_sync_uploads
             WHERE room_code = ? AND expires_at >= ?
             ORDER BY received_at DESC
             LIMIT 80`
          )
          .bind(roomCode, now)
          .all();
        const rows = Array.isArray(res?.results) ? res.results : [];
        uploads = rows.map((r: any) => ({
          id: String(r.id),
          photoId: String(r.photo_id || r.id),
          sessionId: String(r.room_code),
          roomCode: String(r.room_code),
          teacherId: String(r.teacher_id || ''),
          teacherName: String(r.teacher_name || 'Guru SiMantri'),
          title: String(r.title || 'Dokumen / Lembar Jawaban'),
          targetMode: normalizeTargetMode(r.target_mode),
          status: normalizePhotoStatus(r.status),
          note: r.note ? String(r.note) : undefined,
          imageDataUrl: String(r.image_data_url || ''),
          uploadedAt: Number(r.uploaded_at) || now,
          receivedAt: Number(r.received_at) || now,
          processedAt: r.processed_at ? Number(r.processed_at) : undefined,
          expiresAt: Number(r.expires_at) || session.expires_at,
        }));
      } catch {}
    }

    if (uploads.length === 0) {
      uploads = (memoryAndroidUploads.get(roomCode) || []).filter((u) => u.expiresAt >= now);
    }

    return jsonResponse({
      ok: true,
      success: true,
      roomCode,
      roomId: roomCode,
      status: session.status,
      expiresAt: session.expires_at,
      totalReceived: uploads.length,
      uploads,
    });
  }

  // Android v2.1.0: DELETE /api/mobile-sync/session/:roomCode — Close session & delete temporary photos
  if (segments[0] === 'session' && segments.length === 2 && request.method === 'DELETE') {
    const roomCode = normalizeRoomCode(decodeURIComponent(segments[1] || ''));
    if (!roomCode) {
      return jsonResponse({ ok: false, success: false, message: 'Kode ruang tidak valid.' }, 400);
    }

    memorySessions.delete(roomCode);
    memoryAndroidUploads.delete(roomCode);
    memoryImages.delete(roomCode);
    uploadRateBuckets.delete(roomCode);

    if (db) {
      try {
        await ensureTables(db);
        await db.batch([
          db.prepare('DELETE FROM mobile_sync_uploads WHERE room_code = ?').bind(roomCode),
          db.prepare('DELETE FROM mobile_scanner_images WHERE room_id = ?').bind(roomCode),
          db.prepare('DELETE FROM mobile_scanner_sessions WHERE room_id = ?').bind(roomCode),
        ]);
      } catch {}
    }

    return jsonResponse({
      ok: true,
      success: true,
      roomCode,
      message: 'Sesi penerimaan foto ditutup dan data sementara dibersihkan.',
    });
  }

  // Android v2.1.0: DELETE /api/mobile-sync/session/:roomCode/uploads/:uploadId — Delete single received photo
  if (
    segments[0] === 'session' &&
    segments.length === 4 &&
    segments[2] === 'uploads' &&
    request.method === 'DELETE'
  ) {
    const roomCode = normalizeRoomCode(decodeURIComponent(segments[1] || ''));
    const uploadId = decodeURIComponent(segments[3] || '').trim();
    if (!roomCode || !uploadId) {
      return jsonResponse({ ok: false, success: false, message: 'Parameter tidak lengkap.' }, 400);
    }

    const memList = memoryAndroidUploads.get(roomCode);
    if (memList) {
      memoryAndroidUploads.set(roomCode, memList.filter((u) => u.id !== uploadId));
    }
    if (db) {
      try {
        await ensureTables(db);
        await db
          .prepare('DELETE FROM mobile_sync_uploads WHERE room_code = ? AND id = ?')
          .bind(roomCode, uploadId)
          .run();
      } catch {}
    }

    return jsonResponse({
      ok: true,
      success: true,
      roomCode,
      deletedId: uploadId,
      message: 'Foto berhasil dihapus dari sesi.',
    });
  }

  // PATCH /api/mobile-sync/session/:roomCode/uploads/:uploadId — Update photo processing lifecycle status
  if (
    segments[0] === 'session' &&
    segments.length === 4 &&
    segments[2] === 'uploads' &&
    request.method === 'PATCH'
  ) {
    const roomCode = normalizeRoomCode(decodeURIComponent(segments[1] || ''));
    const uploadId = decodeURIComponent(segments[3] || '').trim();
    if (!roomCode || !uploadId) {
      return jsonResponse({ ok: false, success: false, message: 'Parameter tidak lengkap.' }, 400);
    }
    const nextStatus = normalizePhotoStatus(body?.status);
    const note = body?.note ? String(body.note).slice(0, 240) : undefined;
    const processedAt = nextStatus === 'processed' || nextStatus === 'error' ? now : undefined;

    const memList = memoryAndroidUploads.get(roomCode);
    if (memList) {
      memoryAndroidUploads.set(
        roomCode,
        memList.map((u) =>
          u.id === uploadId || u.photoId === uploadId
            ? { ...u, status: nextStatus, note: note ?? u.note, processedAt: processedAt ?? u.processedAt }
            : u
        )
      );
    }
    if (db) {
      try {
        await ensureTables(db);
        await db
          .prepare(
            `UPDATE mobile_sync_uploads
             SET status = ?, note = COALESCE(?, note), processed_at = COALESCE(?, processed_at)
             WHERE room_code = ? AND (id = ? OR photo_id = ?)`
          )
          .bind(nextStatus, note ?? null, processedAt ?? null, roomCode, uploadId, uploadId)
          .run();
      } catch {}
    }

    return jsonResponse({
      ok: true,
      success: true,
      roomCode,
      id: uploadId,
      photoId: uploadId,
      status: nextStatus,
      processedAt,
    });
  }

  // GET /api/mobile-sync/session/:roomCode/uploads/:uploadId/status — Lightweight status check for HP feedback
  if (
    segments[0] === 'session' &&
    segments.length === 5 &&
    segments[2] === 'uploads' &&
    segments[4] === 'status' &&
    request.method === 'GET'
  ) {
    const roomCode = normalizeRoomCode(decodeURIComponent(segments[1] || ''));
    const uploadId = decodeURIComponent(segments[3] || '').trim();
    if (!roomCode || !uploadId) {
      return jsonResponse({ ok: false, success: false, message: 'Parameter tidak lengkap.' }, 400);
    }

    if (db) {
      try {
        await ensureTables(db);
        const row = await db
          .prepare(
            `SELECT id, photo_id, status, note, received_at, processed_at
             FROM mobile_sync_uploads
             WHERE room_code = ? AND (id = ? OR photo_id = ?)
             LIMIT 1`
          )
          .bind(roomCode, uploadId, uploadId)
          .first();
        if (row) {
          return jsonResponse({
            ok: true,
            success: true,
            id: String(row.id),
            photoId: String(row.photo_id || row.id),
            status: normalizePhotoStatus(row.status),
            note: row.note ? String(row.note) : undefined,
            receivedAt: Number(row.received_at) || now,
            processedAt: row.processed_at ? Number(row.processed_at) : undefined,
          });
        }
      } catch {}
    }

    const memHit = (memoryAndroidUploads.get(roomCode) || []).find(
      (u) => u.id === uploadId || u.photoId === uploadId
    );
    if (!memHit) {
      return jsonResponse({ ok: false, success: false, error: 'NOT_FOUND', message: 'Status foto tidak ditemukan.' }, 404);
    }
    return jsonResponse({
      ok: true,
      success: true,
      id: memHit.id,
      photoId: memHit.photoId,
      status: memHit.status,
      note: memHit.note,
      receivedAt: memHit.receivedAt,
      processedAt: memHit.processedAt,
    });
  }

  // 0. GET /api/mobile-sync/session/list (used by network latency probe)
  if (joined === 'session/list' && request.method === 'GET') {
    return jsonResponse({
      success: true,
      activeSessions: memorySessions.size,
      timestamp: now,
    });
  }

  // 1. POST /api/mobile-sync/session/init
  if (joined === 'session/init' && request.method === 'POST') {
    const cleanId = String(body?.roomId || '').trim();
    if (!cleanId) {
      return jsonResponse({ success: false, message: 'Room ID wajib disertakan.' }, 400);
    }

    let session = await getSession(db, cleanId);
    if (!session) {
      session = createDefaultSession(cleanId, now, String(body?.guruId || ''), String(body?.examId || ''));
      await upsertInitialSession(db, session);
    } else {
      const shouldResetToWaiting =
        session.status === 'disconnected-by-laptop' ||
        session.status === 'closed' ||
        session.status === 'invalid';
      if (shouldResetToWaiting) {
        session.status = 'waiting';
        session.disconnect_message = '';
      }
      session.last_ping_laptop = now;
      session.expires_at = now + SESSION_TTL_MS;
      memorySessions.set(cleanId, session);

      if (db) {
        try {
          await ensureTables(db);
          await db
            .prepare(
              `UPDATE mobile_scanner_sessions
               SET last_ping_laptop = ?,
                   expires_at = ?,
                   status = CASE WHEN status IN ('disconnected-by-laptop', 'closed', 'invalid') THEN 'waiting' ELSE status END,
                   disconnect_message = CASE WHEN status IN ('disconnected-by-laptop', 'closed', 'invalid') THEN '' ELSE disconnect_message END
               WHERE room_id = ?`
            )
            .bind(now, session.expires_at, cleanId)
            .run();
        } catch {}
      }
    }

    return jsonResponse({
      success: true,
      roomId: cleanId,
      status: session.status,
      hpConnected: session.status === 'connected',
      expiresAt: session.expires_at,
    });
  }

  // 2. POST /api/mobile-sync/session/join
  if (joined === 'session/join' && request.method === 'POST') {
    const cleanId = String(body?.roomId || '').trim();
    if (!cleanId) {
      return jsonResponse({ success: false, message: 'Room ID tidak valid.' }, 400);
    }

    const deviceInfo = body?.deviceInfo ? String(body.deviceInfo).slice(0, 320) : '';
    let session = await getSession(db, cleanId);
    if (!session) {
      session = createDefaultSession(cleanId, now);
      session.status = 'connected';
      session.last_ping_mobile = now;
      session.device_info = deviceInfo;
      await upsertInitialSession(db, session);
    }

    session.status = 'connected';
    session.last_ping_mobile = now;
    session.expires_at = now + SESSION_TTL_MS;
    session.disconnect_message = '';
    if (deviceInfo) {
      session.device_info = deviceInfo;
    }
    memorySessions.set(cleanId, session);

    if (db) {
      try {
        await ensureTables(db);
        await db
          .prepare(
            `UPDATE mobile_scanner_sessions
             SET status = 'connected',
                 disconnect_message = '',
                 last_ping_mobile = ?,
                 expires_at = ?,
                 device_info = CASE WHEN ? != '' THEN ? ELSE device_info END
             WHERE room_id = ?`
          )
          .bind(now, session.expires_at, deviceInfo, deviceInfo, cleanId)
          .run();
      } catch {}
    }

    return jsonResponse({
      success: true,
      message: 'HP Berhasil Terhubung ke Laptop!',
      status: 'connected',
      expiresAt: session.expires_at,
    });
  }

  // 3. Routes matching session/:roomId/:action
  if (segments[0] === 'session' && segments.length >= 3) {
    let cleanId = '';
    try {
      cleanId = decodeURIComponent(segments[1] || '').trim();
    } catch {
      cleanId = String(segments[1] || '').trim();
    }
    const action = segments[2];

    if (!cleanId) {
      return jsonResponse({ success: false, message: 'Room ID tidak valid.' }, 400);
    }

    // 3a. GET /api/mobile-sync/session/:roomId/status (also supports ?action=join fallback for restrictive proxies)
    if (action === 'status' && request.method === 'GET') {
      const url = new URL(request.url);
      const isMobile = url.searchParams.get('client') === 'mobile';
      const isExplicitJoin = url.searchParams.get('action') === 'join';
      const qDeviceInfo = (url.searchParams.get('deviceInfo') || '').slice(0, 320);

      let session = await getSession(db, cleanId);

      if (!session) {
        session = createDefaultSession(cleanId, now);
        if (isMobile) {
          session.status = 'connected';
          session.last_ping_mobile = now;
          session.device_info = qDeviceInfo;
        }
        await upsertInitialSession(db, session);
      } else if (isMobile) {
        const shouldReactivate =
          isExplicitJoin ||
          session.status === 'waiting' ||
          session.status === 'closed' ||
          session.status === 'invalid';

        if (shouldReactivate) {
          session.status = 'connected';
          session.disconnect_message = '';
        }
        if (qDeviceInfo) {
          session.device_info = qDeviceInfo;
        }
        session.last_ping_mobile = now;
        session.expires_at = now + SESSION_TTL_MS;
        memorySessions.set(cleanId, session);

        if (db) {
          try {
            await ensureTables(db);
            if (isExplicitJoin) {
              await db
                .prepare(
                  `UPDATE mobile_scanner_sessions
                   SET status = 'connected',
                       disconnect_message = '',
                       last_ping_mobile = ?,
                       expires_at = ?,
                       device_info = CASE WHEN ? != '' THEN ? ELSE device_info END
                   WHERE room_id = ?`
                )
                .bind(now, session.expires_at, qDeviceInfo, qDeviceInfo, cleanId)
                .run();
            } else {
              await db
                .prepare(
                  `UPDATE mobile_scanner_sessions
                   SET last_ping_mobile = ?,
                       expires_at = ?,
                       status = CASE WHEN status IN ('waiting', 'closed', 'invalid') THEN 'connected' ELSE status END,
                       disconnect_message = CASE WHEN status IN ('waiting', 'closed', 'invalid') THEN '' ELSE disconnect_message END
                   WHERE room_id = ?`
                )
                .bind(now, session.expires_at, cleanId)
                .run();
            }
          } catch {}
        }
      } else {
        session.last_ping_laptop = now;
        session.expires_at = now + SESSION_TTL_MS;
        memorySessions.set(cleanId, session);

        if (db) {
          try {
            await ensureTables(db);
            await db
              .prepare(
                `UPDATE mobile_scanner_sessions
                 SET last_ping_laptop = ?, expires_at = ?
                 WHERE room_id = ?`
              )
              .bind(now, session.expires_at, cleanId)
              .run();
          } catch {}
        }
      }

      const pendingImagesCount = await countPendingImages(
        db,
        cleanId,
        Array.isArray(session.pending_images) ? session.pending_images.length : 0
      );

      return jsonResponse({
        success: true,
        exists: true,
        status: session.status,
        hpConnected: session.status === 'connected',
        deviceInfo: session.device_info || '',
        disconnectMessage: session.disconnect_message || '',
        pendingImagesCount,
        totalImagesReceived: session.total_images_received,
        expiresAt: session.expires_at,
      });
    }

    // 3b. POST /api/mobile-sync/session/:roomId/upload
    if (action === 'upload' && request.method === 'POST') {
      let session = await getSession(db, cleanId);
      if (!session) {
        session = createDefaultSession(cleanId, now);
        session.status = 'connected';
        session.last_ping_mobile = now;
        await upsertInitialSession(db, session);
      }

      if (session.status === 'disconnected-by-laptop') {
        return jsonResponse(
          {
            success: false,
            status: 'disconnected-by-laptop',
            message: session.disconnect_message || 'Koneksi ke HP telah diputuskan oleh Guru dari Laptop.',
          },
          409
        );
      }

      const rawImages = body?.images;
      const imageList: string[] = Array.isArray(rawImages)
        ? rawImages.filter((x) => typeof x === 'string' && x.length > 0)
        : typeof rawImages === 'string' && rawImages.length > 0
        ? [rawImages]
        : [];

      let insertedToD1 = false;
      if (db && imageList.length > 0) {
        try {
          await ensureTables(db);
          for (const imgData of imageList) {
            await db
              .prepare('INSERT INTO mobile_scanner_images (room_id, image_data, created_at) VALUES (?, ?, ?)')
              .bind(cleanId, imgData, now)
              .run();
          }
          insertedToD1 = true;
        } catch {
          insertedToD1 = false;
        }
      }

      if (!insertedToD1 && imageList.length > 0) {
        const list = memoryImages.get(cleanId) || [];
        for (const imgData of imageList) {
          memoryImageSeq += 1;
          list.push({ id: memoryImageSeq, data: imgData });
        }
        memoryImages.set(cleanId, list);
      }

      session.status = 'connected';
      session.last_ping_mobile = now;
      session.expires_at = now + SESSION_TTL_MS;
      session.total_images_received += imageList.length;
      memorySessions.set(cleanId, session);

      if (db) {
        try {
          await db
            .prepare(
              `UPDATE mobile_scanner_sessions
               SET status = 'connected',
                   disconnect_message = '',
                   last_ping_mobile = ?,
                   expires_at = ?,
                   total_images_received = total_images_received + ?
               WHERE room_id = ?`
            )
            .bind(now, session.expires_at, imageList.length, cleanId)
            .run();
        } catch {}
      }

      return jsonResponse({
        success: true,
        message: `${imageList.length} foto lembar jawaban berhasil dikirim ke server relay!`,
        uploadedCount: imageList.length,
        totalReceived: session.total_images_received,
      });
    }

    // 3c. GET /api/mobile-sync/session/:roomId/poll-images
    if (action === 'poll-images' && request.method === 'GET') {
      const retrieved: string[] = [];

      // Drain D1 atomic image queue first
      if (db) {
        try {
          await ensureTables(db);
          const rowsResult = await db
            .prepare('SELECT id, image_data FROM mobile_scanner_images WHERE room_id = ? ORDER BY id ASC LIMIT 30')
            .bind(cleanId)
            .all();
          const rows = Array.isArray(rowsResult?.results) ? rowsResult.results : [];
          if (rows.length > 0) {
            let maxId = 0;
            for (const row of rows) {
              if (row.image_data) retrieved.push(String(row.image_data));
              const rowId = Number(row.id) || 0;
              if (rowId > maxId) maxId = rowId;
            }
            if (maxId > 0) {
              await db
                .prepare('DELETE FROM mobile_scanner_images WHERE room_id = ? AND id <= ?')
                .bind(cleanId, maxId)
                .run();
            }
          }
        } catch {}
      }

      // Drain any isolate memory images fallback
      const memList = memoryImages.get(cleanId);
      if (memList && memList.length > 0) {
        for (const item of memList) {
          retrieved.push(item.data);
        }
        memoryImages.delete(cleanId);
      }

      // Also drain any legacy JSON pending_images column
      const session = await getSession(db, cleanId);
      if (session && Array.isArray(session.pending_images) && session.pending_images.length > 0) {
        retrieved.push(...session.pending_images);
        session.pending_images = [];
        session.last_ping_laptop = now;
        memorySessions.set(cleanId, session);
        if (db) {
          try {
            await db
              .prepare("UPDATE mobile_scanner_sessions SET pending_images = '[]', last_ping_laptop = ? WHERE room_id = ?")
              .bind(now, cleanId)
              .run();
          } catch {}
        }
      } else if (db && retrieved.length > 0) {
        try {
          await db
            .prepare('UPDATE mobile_scanner_sessions SET last_ping_laptop = ? WHERE room_id = ?')
            .bind(now, cleanId)
            .run();
        } catch {}
      }

      return jsonResponse({
        success: true,
        images: retrieved,
      });
    }

    // 3d. POST /api/mobile-sync/session/:roomId/disconnect
    if (action === 'disconnect' && request.method === 'POST') {
      const nextStatus = body?.by === 'mobile' ? 'disconnected-by-mobile' : 'disconnected-by-laptop';
      const reasonMsg =
        body?.message ||
        (body?.by === 'mobile'
          ? 'Koneksi ke Laptop telah diputuskan langsung oleh pengguna HP.'
          : 'Koneksi ke perangkat HP Android / Tablet telah diputuskan oleh Guru dari Laptop/PC.');

      let session = await getSession(db, cleanId);
      if (!session) {
        session = createDefaultSession(cleanId, now);
        session.status = nextStatus;
        session.disconnect_message = reasonMsg;
        await upsertInitialSession(db, session);
      }

      session.status = nextStatus;
      session.disconnect_message = reasonMsg;
      session.last_ping_mobile = now;
      session.last_ping_laptop = now;
      memorySessions.set(cleanId, session);

      if (db) {
        try {
          await ensureTables(db);
          await db
            .prepare(
              `UPDATE mobile_scanner_sessions
               SET status = ?, disconnect_message = ?, last_ping_mobile = ?, last_ping_laptop = ?
               WHERE room_id = ?`
            )
            .bind(nextStatus, reasonMsg, now, now, cleanId)
            .run();
        } catch {}
      }

      return jsonResponse({
        success: true,
        message: 'Koneksi berhasil diputuskan secara real-time.',
      });
    }

    // 3e. POST /api/mobile-sync/session/:roomId/close
    if (action === 'close' && request.method === 'POST') {
      if (body?.explicit === true) {
        const msg = body?.message || 'Sesi Koreksi Massal ditutup oleh Guru.';
        const session = await getSession(db, cleanId);
        if (session) {
          session.status = 'closed';
          session.disconnect_message = msg;
          session.last_ping_laptop = now;
          memorySessions.set(cleanId, session);
        }
        if (db) {
          try {
            await ensureTables(db);
            await db
              .prepare(
                `UPDATE mobile_scanner_sessions
                 SET status = 'closed', disconnect_message = ?, last_ping_laptop = ?
                 WHERE room_id = ?`
              )
              .bind(msg, now, cleanId)
              .run();
          } catch {}
        }
      }
      return jsonResponse({
        success: true,
        message: body?.explicit === true ? 'Sesi berhasil ditutup.' : 'Sesi dipertahankan untuk reload-proof sync.',
      });
    }

    // 3f. POST /api/mobile-sync/session/:roomId/signal (Cross-isolate persisted in D1)
    if (action === 'signal' && request.method === 'POST') {
      const from = body?.from;
      const type = String(body?.type || '');
      if ((from !== 'laptop' && from !== 'mobile') || !type) {
        return jsonResponse({ success: false, message: 'Parameter sinyal WebRTC tidak valid.' }, 400);
      }

      const serializedPayload = JSON.stringify(body?.payload ?? null);

      if (db) {
        try {
          const ok = await ensureTables(db);
          if (ok) {
            if (type === 'offer') {
              await db
                .prepare("DELETE FROM mobile_scanner_signals WHERE room_id = ? AND created_at < ?")
                .bind(cleanId, now - 10_000)
                .run();
            } else {
              await db
                .prepare('DELETE FROM mobile_scanner_signals WHERE room_id = ? AND created_at < ?')
                .bind(cleanId, now - SIGNAL_TTL_MS)
                .run();
            }

            const insertRes = await db
              .prepare(
                'INSERT INTO mobile_scanner_signals (room_id, sender, type, payload, created_at) VALUES (?, ?, ?, ?, ?)'
              )
              .bind(cleanId, from, type, serializedPayload, now)
              .run();

            const insertedId = Number(insertRes?.meta?.last_row_id) || 0;
            return jsonResponse({ success: true, id: insertedId });
          }
        } catch {
          // Fall through to memorySignals
        }
      }

      let bucket = memorySignals.get(cleanId);
      if (!bucket) {
        bucket = { seq: 0, items: [] };
        memorySignals.set(cleanId, bucket);
      }
      if (type === 'offer') {
        bucket.items = bucket.items.filter((s) => now - s.createdAt < 10_000 && s.type !== 'offer' && s.type !== 'answer' && s.type !== 'ice');
      }
      bucket.seq += 1;
      bucket.items.push({
        id: bucket.seq,
        from,
        type,
        payload: body?.payload,
        createdAt: now,
      });
      if (bucket.items.length > 120) {
        bucket.items = bucket.items.slice(-80);
      }
      return jsonResponse({ success: true, id: bucket.seq });
    }

    // 3g. GET /api/mobile-sync/session/:roomId/signals (Cross-isolate persisted in D1)
    if (action === 'signals' && request.method === 'GET') {
      const url = new URL(request.url);
      const target = url.searchParams.get('for') === 'mobile' ? 'mobile' : 'laptop';
      const since = Math.max(0, Number(url.searchParams.get('since')) || 0);

      if (db) {
        try {
          const ok = await ensureTables(db);
          if (ok) {
            const maxRow = await db
              .prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM mobile_scanner_signals WHERE room_id = ?')
              .bind(cleanId)
              .first();
            const maxId = Number(maxRow?.max_id) || 0;
            const effectiveSince = maxId > 0 && maxId < since ? 0 : since;

            const rowsRes = await db
              .prepare(
                'SELECT id, sender, type, payload, created_at FROM mobile_scanner_signals WHERE room_id = ? AND sender != ? AND id > ? AND created_at >= ? ORDER BY id ASC LIMIT 80'
              )
              .bind(cleanId, target, effectiveSince, now - SIGNAL_TTL_MS)
              .all();

            const rows = Array.isArray(rowsRes?.results) ? rowsRes.results : [];
            const matching = rows.map((r: any) => {
              let parsedPayload: any = null;
              try {
                parsedPayload = r.payload ? JSON.parse(String(r.payload)) : null;
              } catch {
                parsedPayload = null;
              }
              return {
                id: Number(r.id) || 0,
                from: r.sender === 'mobile' ? 'mobile' : 'laptop',
                type: String(r.type || ''),
                payload: parsedPayload,
                createdAt: Number(r.created_at) || now,
              };
            });
            const lastId = matching.length > 0 ? matching[matching.length - 1].id : effectiveSince;
            return jsonResponse({ success: true, signals: matching, lastId, maxId });
          }
        } catch {
          // Fall through to memorySignals
        }
      }

      const bucket = memorySignals.get(cleanId);
      if (!bucket) {
        return jsonResponse({ success: true, signals: [], lastId: 0, maxId: 0 });
      }
      bucket.items = bucket.items.filter((s) => now - s.createdAt < SIGNAL_TTL_MS);
      const maxId = bucket.seq || 0;
      const effectiveSince = maxId > 0 && maxId < since ? 0 : since;
      const matching = bucket.items.filter((s) => s.from !== target && s.id > effectiveSince);
      const lastId = matching.length > 0 ? matching[matching.length - 1].id : effectiveSince;
      return jsonResponse({ success: true, signals: matching, lastId, maxId });
    }
  }

  return jsonResponse({ ok: false, success: false, error: 'NOT_FOUND', message: 'Endpoint mobile-sync tidak dikenali.' }, 404);
}
