// Cloudflare Pages Function: DELETE /api/teachers/:id
// Atomically deletes a teacher account from D1 master state, teachers slice, meta, and sync_delta_log.

import {
  D1Env,
  NO_STORE_HEADERS,
  ensureRealtimeSchema,
  buildEtag,
} from '../_syncHelper';

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: NO_STORE_HEADERS });
}

export async function onRequestDelete(context: { request: Request; params: { id?: string }; env: D1Env }) {
  const { params, env } = context;
  const id = String(params?.id || '').trim();

  if (!id) {
    return new Response(
      JSON.stringify({ success: false, message: 'ID guru wajib diisi.' }),
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (id === 'tch-admin') {
    return new Response(
      JSON.stringify({
        ok: false,
        success: false,
        error: 'PROTECTED_ADMIN_ACCOUNT',
        message: 'Akun Administrator utama tidak boleh dihapus.',
      }),
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (!env.DB) {
    return new Response(
      JSON.stringify({
        success: false,
        code: 'D1_UNAVAILABLE',
        message: 'Database cloud (Cloudflare D1) belum terhubung. Penghapusan guru gagal.',
      }),
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    await ensureRealtimeSchema(env.DB);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    let masterState: any = { version: 1, teachers: [], deletedIds: [] };
    let nextVersion = 2;

    const row = await env.DB.prepare('SELECT data, version FROM simantri_state WHERE id = ?').bind('master').first();
    if (row && row.data) {
      try {
        masterState = JSON.parse(row.data);
        nextVersion = (Number(row.version) || Number(masterState.version) || 1) + 1;
      } catch {}
    }

    const updatedTeachers = (Array.isArray(masterState.teachers) ? masterState.teachers : []).filter(
      (t: any) => t && t.id !== id
    );
    const updatedDeleted = Array.from(
      new Set([...(Array.isArray(masterState.deletedIds) ? masterState.deletedIds : []), id])
    ).slice(-1000);

    masterState.teachers = updatedTeachers;
    masterState.deletedIds = updatedDeleted;
    masterState.version = nextVersion;
    masterState.lastUpdated = nowIso;

    const txId = `tx_tch_del_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
    const deltaPayload = JSON.stringify({
      mode: 'delta',
      deletedIds: [id],
    });

    await env.DB.batch([
      env.DB.prepare(`
        INSERT INTO simantri_state (id, data, version, updated_at)
        VALUES ('master', ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          data = excluded.data,
          version = excluded.version,
          updated_at = excluded.updated_at
      `).bind(JSON.stringify(masterState), nextVersion, nowIso),

      env.DB.prepare(`
        INSERT INTO simantri_state (id, data, version, updated_at)
        VALUES ('teachers', ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          data = excluded.data,
          version = excluded.version,
          updated_at = excluded.updated_at
      `).bind(JSON.stringify(updatedTeachers), nextVersion, nowIso),

      env.DB.prepare(`
        INSERT INTO app_state_meta (key, version, last_updated)
        VALUES ('master', ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          version = excluded.version,
          last_updated = excluded.last_updated
      `).bind(nextVersion, nowIso),

      env.DB.prepare(`
        INSERT OR IGNORE INTO sync_delta_log
          (tx_id, slice, entity_id, action, patch_data, field_timestamps, device_id, tab_id, version, updated_at_ms, updated_at)
        VALUES (?, 'teachers', ?, 'DELETE', ?, NULL, 'cloud_admin', 'server', ?, ?, ?)
      `).bind(txId, id, deltaPayload, nextVersion, nowMs, nowIso),
    ]);

    const etag = buildEtag(nextVersion, nowMs);
    return new Response(
      JSON.stringify({
        success: true,
        message: 'Akun guru berhasil dihapus permanen dari cloud D1.',
        deletedId: id,
        remainingCount: updatedTeachers.length,
        version: nextVersion,
        updatedAtMs: nowMs,
        etag,
        data: masterState,
      }),
      {
        status: 200,
        headers: {
          ...NO_STORE_HEADERS,
          ETag: etag,
          'X-Sync-Version': String(nextVersion),
          'X-Sync-Timestamp-Ms': String(nowMs),
        },
      }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({
        success: false,
        message: 'Gagal menghapus akun guru di Cloudflare D1: ' + (err?.message || 'Error'),
      }),
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
