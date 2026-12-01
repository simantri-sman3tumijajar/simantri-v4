// Cloudflare Pages Functions: Edge & D1 Mobile Scanner Sync API (/api/mobile-sync/*)
// Supports 12-hour reload-proof sessions over 4G/Hotspot/Wi-Fi with strict anti-cache headers.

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

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

const API_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept',
};

// In-memory fallback map per Worker isolate when D1 is absent
const memorySessions = new Map<string, MobileSessionRecord>();
const memorySignals = new Map<
  string,
  {
    seq: number;
    items: Array<{ id: number; from: 'laptop' | 'mobile'; type: string; payload: any; createdAt: number }>;
  }
>();
let tableInitialized = false;

function jsonResponse(payload: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: API_HEADERS,
  });
}

async function ensureTable(db: any): Promise<void> {
  if (!db || tableInitialized) return;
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
    tableInitialized = true;
  } catch {
    // Graceful fallback to memorySessions if D1 unavailable
  }
}

async function getSession(db: any, roomId: string): Promise<MobileSessionRecord | null> {
  const now = Date.now();
  if (db) {
    try {
      await ensureTable(db);
      const row = await db
        .prepare('SELECT * FROM mobile_scanner_sessions WHERE room_id = ?')
        .bind(roomId)
        .first();
      if (row) {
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
    } catch {
      // Fallback to memorySessions below
    }
  }
  return memorySessions.get(roomId) || null;
}

async function saveSession(db: any, record: MobileSessionRecord): Promise<void> {
  memorySessions.set(record.room_id, record);
  if (!db) return;
  try {
    await ensureTable(db);
    await db
      .prepare(
        `INSERT INTO mobile_scanner_sessions (
          room_id, guru_id, exam_id, status, device_info, disconnect_message,
          pending_images, total_images_received, created_at, last_ping_laptop, last_ping_mobile, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(room_id) DO UPDATE SET
          guru_id = excluded.guru_id,
          exam_id = excluded.exam_id,
          status = excluded.status,
          device_info = excluded.device_info,
          disconnect_message = excluded.disconnect_message,
          pending_images = excluded.pending_images,
          total_images_received = excluded.total_images_received,
          last_ping_laptop = excluded.last_ping_laptop,
          last_ping_mobile = excluded.last_ping_mobile,
          expires_at = excluded.expires_at`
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

export async function onRequest(context: {
  request: Request;
  params: { path?: string[] };
  env: Env;
}) {
  const { request, params, env } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: API_HEADERS });
  }

  const segments = params.path || [];
  const joined = segments.join('/');
  const now = Date.now();
  const db = env?.DB;

  let body: any = {};
  if (request.method === 'POST' || request.method === 'PUT') {
    try {
      body = await request.json();
    } catch {
      body = {};
    }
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
    } else {
      session.last_ping_laptop = now;
      session.expires_at = now + SESSION_TTL_MS;
      if (
        session.status === 'disconnected-by-laptop' ||
        session.status === 'closed' ||
        session.status === 'invalid'
      ) {
        session.status = 'waiting';
        session.disconnect_message = '';
      }
    }

    await saveSession(db, session);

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

    let session = await getSession(db, cleanId);
    if (!session) {
      // Auto-hydrate reload-proof session room if room ID is valid
      session = createDefaultSession(cleanId, now);
    }

    session.status = 'connected';
    session.last_ping_mobile = now;
    session.expires_at = now + SESSION_TTL_MS;
    session.disconnect_message = '';
    if (body?.deviceInfo) {
      session.device_info = String(body.deviceInfo);
    }

    await saveSession(db, session);

    return jsonResponse({
      success: true,
      message: 'HP Berhasil Terhubung ke Laptop!',
      status: 'connected',
      expiresAt: session.expires_at,
    });
  }

  // 3. Routes matching session/:roomId/:action
  if (segments[0] === 'session' && segments.length >= 3) {
    const cleanId = decodeURIComponent(segments[1] || '').trim();
    const action = segments[2];

    if (!cleanId) {
      return jsonResponse({ success: false, message: 'Room ID tidak valid.' }, 400);
    }

    // 3a. GET /api/mobile-sync/session/:roomId/status
    if (action === 'status' && request.method === 'GET') {
      const url = new URL(request.url);
      const isMobile = url.searchParams.get('client') === 'mobile';
      let session = await getSession(db, cleanId);

      if (!session) {
        session = createDefaultSession(cleanId, now);
        if (isMobile) {
          session.status = 'connected';
          session.last_ping_mobile = now;
        }
        await saveSession(db, session);
      } else {
        if (isMobile) {
          session.last_ping_mobile = now;
          if (session.status === 'waiting' || session.status === 'closed' || session.status === 'invalid') {
            session.status = 'connected';
            session.disconnect_message = '';
          }
        } else {
          session.last_ping_laptop = now;
        }
        session.expires_at = now + SESSION_TTL_MS;
        await saveSession(db, session);
      }

      return jsonResponse({
        success: true,
        exists: true,
        status: session.status,
        hpConnected: session.status === 'connected',
        deviceInfo: session.device_info || '',
        disconnectMessage: session.disconnect_message || '',
        pendingImagesCount: session.pending_images.length,
        totalImagesReceived: session.total_images_received,
        expiresAt: session.expires_at,
      });
    }

    // 3b. POST /api/mobile-sync/session/:roomId/upload
    if (action === 'upload' && request.method === 'POST') {
      let session = await getSession(db, cleanId);
      if (!session) {
        session = createDefaultSession(cleanId, now);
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

      session.status = 'connected';
      session.last_ping_mobile = now;
      session.expires_at = now + SESSION_TTL_MS;
      if (imageList.length > 0) {
        session.pending_images.push(...imageList);
        session.total_images_received += imageList.length;
      }

      await saveSession(db, session);

      return jsonResponse({
        success: true,
        message: `${imageList.length} foto lembar jawaban berhasil dikirim ke server relay!`,
        uploadedCount: imageList.length,
        totalReceived: session.total_images_received,
      });
    }

    // 3c. GET /api/mobile-sync/session/:roomId/poll-images
    if (action === 'poll-images' && request.method === 'GET') {
      const session = await getSession(db, cleanId);
      if (!session || session.pending_images.length === 0) {
        return jsonResponse({ success: true, images: [] });
      }

      const retrieved = [...session.pending_images];
      session.pending_images = [];
      session.last_ping_laptop = now;
      await saveSession(db, session);

      return jsonResponse({
        success: true,
        images: retrieved,
      });
    }

    // 3d. POST /api/mobile-sync/session/:roomId/disconnect
    if (action === 'disconnect' && request.method === 'POST') {
      let session = await getSession(db, cleanId);
      if (!session) {
        session = createDefaultSession(cleanId, now);
      }

      session.status = body?.by === 'mobile' ? 'disconnected-by-mobile' : 'disconnected-by-laptop';
      session.disconnect_message =
        body?.message ||
        (body?.by === 'mobile'
          ? 'Koneksi ke Laptop telah diputuskan langsung oleh pengguna HP.'
          : 'Koneksi ke perangkat HP Android / Tablet telah diputuskan oleh Guru dari Laptop/PC.');
      session.last_ping_mobile = now;
      session.last_ping_laptop = now;
      await saveSession(db, session);

      return jsonResponse({
        success: true,
        message: 'Koneksi berhasil diputuskan secara real-time.',
      });
    }

    // 3e. POST /api/mobile-sync/session/:roomId/close
    if (action === 'close' && request.method === 'POST') {
      // Only close session if explicitly requested by the teacher (never on passive page reload)
      if (body?.explicit === true) {
        const session = await getSession(db, cleanId);
        if (session) {
          session.status = 'closed';
          session.disconnect_message = body?.message || 'Sesi Koreksi Massal ditutup oleh Guru.';
          session.last_ping_laptop = now;
          await saveSession(db, session);
        }
      }
      return jsonResponse({
        success: true,
        message: body?.explicit === true ? 'Sesi berhasil ditutup.' : 'Sesi dipertahankan untuk reload-proof sync.',
      });
    }

    // 3f. POST /api/mobile-sync/session/:roomId/signal
    if (action === 'signal' && request.method === 'POST') {
      const from = body?.from;
      const type = body?.type;
      if ((from !== 'laptop' && from !== 'mobile') || !type) {
        return jsonResponse({ success: false, message: 'Parameter sinyal WebRTC tidak valid.' }, 400);
      }
      let bucket = memorySignals.get(cleanId);
      if (!bucket) {
        bucket = { seq: 0, items: [] };
        memorySignals.set(cleanId, bucket);
      }
      if (type === 'offer') {
        bucket.items = bucket.items.filter((s) => now - s.createdAt < 15000 && s.type !== 'offer' && s.type !== 'answer' && s.type !== 'ice');
      }
      bucket.seq += 1;
      bucket.items.push({
        id: bucket.seq,
        from,
        type: String(type),
        payload: body?.payload,
        createdAt: now,
      });
      if (bucket.items.length > 120) {
        bucket.items = bucket.items.slice(-80);
      }
      return jsonResponse({ success: true, id: bucket.seq });
    }

    // 3g. GET /api/mobile-sync/session/:roomId/signals
    if (action === 'signals' && request.method === 'GET') {
      const url = new URL(request.url);
      const target = url.searchParams.get('for') === 'mobile' ? 'mobile' : 'laptop';
      const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
      const bucket = memorySignals.get(cleanId);
      if (!bucket) {
        return jsonResponse({ success: true, signals: [], lastId: since });
      }
      bucket.items = bucket.items.filter((s) => now - s.createdAt < 120_000);
      const matching = bucket.items.filter((s) => s.from !== target && s.id > since);
      const lastId = matching.length > 0 ? matching[matching.length - 1].id : since;
      return jsonResponse({ success: true, signals: matching, lastId });
    }
  }

  return jsonResponse({ success: false, message: 'Endpoint mobile-sync tidak dikenali.' }, 404);
}
