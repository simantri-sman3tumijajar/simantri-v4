// Cloudflare Pages Function: /api/state (GET & POST)
// Backed by Cloudflare D1 SQL Database with ETag/304 & Zero-Cache Headers

import {
  D1Env,
  NO_STORE_HEADERS,
  ensureRealtimeSchema,
  toEpochMs,
  buildEtag,
  isIfNoneMatchHit,
  createNotModifiedResponse,
} from './_syncHelper';

const DEFAULT_STATE = {
  version: 1,
  lastUpdated: new Date().toISOString(),
  schoolInfo: {
    namaSekolah: 'SMAN 3 Tumijajar',
    npsn: '10804791',
    nss: '301120404003',
    akreditasi: 'A',
    alamat: 'Jl. Raya Sumber Rejo, Kec. Tumijajar, Kab. Tulang Bawang Barat, Lampung',
    email: 'info@sman3tumijajar.sch.id',
    website: 'sman3tumijajar.sch.id',
    kepalaSekolah: 'H. Suherman, S.Pd., M.M.',
    nipKepalaSekolah: '197005121995121001',
    tahunAjaranAktif: '2026/2027',
    semesterAktif: 'Genap',
  },
  teachers: [],
  students: [],
  classes: [],
  subjects: [],
  assessments: [],
  announcements: [],
  archives: [],
  feedbacks: [],
  examManagement: {
    examTokens: [],
    gradeTokens: [],
    tokenConfig: { isEnabled: true, tokenStr: 'SMANTRI2026' },
  },
  deletedIds: [],
};

export async function onRequestGet(context: { request: Request; env: D1Env }) {
  const { request, env } = context;

  if (!env.DB) {
    return new Response(
      JSON.stringify({
        success: false,
        code: 'D1_UNAVAILABLE',
        message: 'Database cloud (Cloudflare D1) belum terhubung pada deployment ini.',
      }),
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    await ensureRealtimeSchema(env.DB);

    const row = await env.DB.prepare(
      'SELECT data, version, updated_at FROM simantri_state WHERE id = ?'
    ).bind('master').first();

    if (row && row.data) {
      const parsed = JSON.parse(row.data);
      const version = Number(row.version) || parsed.version || 1;
      const lastUpdated = row.updated_at || parsed.lastUpdated || new Date().toISOString();
      const updatedAtMs = toEpochMs(lastUpdated, Date.now());
      const etag = buildEtag(version, updatedAtMs);

      if (isIfNoneMatchHit(request, etag)) {
        return createNotModifiedResponse(etag, version, updatedAtMs);
      }

      parsed.version = version;
      parsed.lastUpdated = lastUpdated;
      return new Response(
        JSON.stringify({ success: true, data: parsed, version, updatedAtMs, etag }),
        {
          status: 200,
          headers: {
            ...NO_STORE_HEADERS,
            ETag: etag,
            'X-Sync-Version': String(version),
            'X-Sync-Timestamp-Ms': String(updatedAtMs),
          },
        }
      );
    }

    // D1 is connected and healthy, simply not seeded yet
    return new Response(JSON.stringify({ success: true, data: DEFAULT_STATE, isSeedEmpty: true }), {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch (err: any) {
    console.warn('[D1 Pages Function Error]:', err?.message);
    return new Response(
      JSON.stringify({
        success: false,
        code: 'D1_READ_ERROR',
        message: 'Gagal membaca state dari Cloudflare D1: ' + (err?.message || 'Error'),
      }),
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }
}

export async function onRequestPost(context: { request: Request; env: D1Env }) {
  const { request, env } = context;

  if (!env.DB) {
    return new Response(
      JSON.stringify({
        success: false,
        code: 'D1_UNAVAILABLE',
        message: 'Database cloud (Cloudflare D1) belum terhubung. Perubahan gagal disimpan.',
      }),
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const body: any = await request.json();
    if (!body || typeof body !== 'object') {
      return new Response(
        JSON.stringify({ success: false, message: 'Invalid state JSON body' }),
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const targetVer = (Number(body.version) || 0) + 1;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    body.version = targetVer;
    body.lastUpdated = nowIso;

    await ensureRealtimeSchema(env.DB);
    const dataStr = JSON.stringify(body);
    const statements: any[] = [
      env.DB.prepare(`
        INSERT INTO simantri_state (id, data, version, updated_at)
        VALUES ('master', ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          data = excluded.data,
          version = excluded.version,
          updated_at = excluded.updated_at
      `).bind(dataStr, targetVer, nowIso),

      env.DB.prepare(`
        INSERT INTO app_state_meta (key, version, last_updated)
        VALUES ('master', ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          version = excluded.version,
          last_updated = excluded.last_updated
      `).bind(targetVer, nowIso),
    ];

    if (Array.isArray(body.teachers)) {
      const txId = `tx_full_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
      statements.push(
        env.DB.prepare(`
          INSERT INTO simantri_state (id, data, version, updated_at)
          VALUES ('teachers', ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            data = excluded.data,
            version = excluded.version,
            updated_at = excluded.updated_at
        `).bind(JSON.stringify(body.teachers), targetVer, nowIso),
        env.DB.prepare(`
          INSERT OR IGNORE INTO sync_delta_log
            (tx_id, slice, entity_id, action, patch_data, field_timestamps, device_id, tab_id, version, updated_at_ms, updated_at)
          VALUES (?, 'teachers', NULL, 'PATCH', ?, NULL, 'cloud_sync', 'server', ?, ?, ?)
        `).bind(txId, JSON.stringify({ mode: 'full', data: body.teachers }), targetVer, nowMs, nowIso)
      );
    }

    await env.DB.batch(statements);

    const etag = buildEtag(targetVer, nowMs);
    return new Response(
      JSON.stringify({
        success: true,
        version: targetVer,
        updatedAtMs: nowMs,
        lastUpdated: nowIso,
        etag,
        message: 'State berhasil disinkronisasi ke Cloudflare D1!',
      }),
      {
        status: 200,
        headers: {
          ...NO_STORE_HEADERS,
          ETag: etag,
          'X-Sync-Version': String(targetVer),
          'X-Sync-Timestamp-Ms': String(nowMs),
        },
      }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ success: false, error: err?.message || 'Failed to save state' }),
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
