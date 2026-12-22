// Cloudflare Pages Function: /api/state/sync (POST)

import { D1Env, NO_STORE_HEADERS, ensureRealtimeSchema, normalizeTeacherServerRecord } from '../_syncHelper';

export async function onRequestPost(context: { request: Request; env: D1Env }) {
  const { request, env } = context;

  if (!env.DB) {
    return new Response(
      JSON.stringify({
        success: false,
        code: 'D1_UNAVAILABLE',
        message: 'Database cloud (Cloudflare D1) belum terhubung. Sinkronisasi gagal.',
      }),
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const incoming: any = await request.json();
    if (!incoming || typeof incoming !== 'object') {
      return new Response(JSON.stringify({ success: false, message: 'Invalid payload' }), {
        status: 400,
        headers: NO_STORE_HEADERS,
      });
    }

    const nowMs = Date.now();
    const nextVer = (Number(incoming.version) || 1) + 1;
    const nowIso = new Date(nowMs).toISOString();
    incoming.version = nextVer;
    incoming.lastUpdated = nowIso;

    if (Array.isArray(incoming.teachers)) {
      incoming.teachers = incoming.teachers.map((t: any) => normalizeTeacherServerRecord(t, nowMs));
    }

    await ensureRealtimeSchema(env.DB);
    const jsonStr = JSON.stringify(incoming);
    const statements: any[] = [
      env.DB.prepare(`
        INSERT INTO simantri_state (id, data, version, updated_at)
        VALUES ('master', ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          data = excluded.data,
          version = excluded.version,
          updated_at = excluded.updated_at
      `).bind(jsonStr, nextVer, nowIso),
      env.DB.prepare(`
        INSERT INTO app_state_meta (key, version, last_updated)
        VALUES ('master', ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          version = excluded.version,
          last_updated = excluded.last_updated
      `).bind(nextVer, nowIso),
    ];

    if (Array.isArray(incoming.teachers)) {
      const txId = `tx_sync_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
      statements.push(
        env.DB.prepare(`
          INSERT INTO simantri_state (id, data, version, updated_at)
          VALUES ('teachers', ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            data = excluded.data,
            version = excluded.version,
            updated_at = excluded.updated_at
        `).bind(JSON.stringify(incoming.teachers), nextVer, nowIso),
        env.DB.prepare(`
          INSERT OR IGNORE INTO sync_delta_log
            (tx_id, slice, entity_id, action, patch_data, field_timestamps, device_id, tab_id, version, updated_at_ms, updated_at)
          VALUES (?, 'teachers', NULL, 'PATCH', ?, NULL, 'cloud_sync', 'server', ?, ?, ?)
        `).bind(txId, JSON.stringify({ mode: 'full', data: incoming.teachers }), nextVer, nowMs, nowIso)
      );
    }

    await env.DB.batch(statements);

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Data berhasil disinkronkan ke Cloudflare D1!',
        data: incoming,
        version: nextVer,
        updatedAtMs: nowMs,
        lastUpdated: nowIso,
      }),
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ success: false, error: err?.message || 'Sync error' }),
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
