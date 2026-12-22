// Cloudflare Pages Function: POST /api/teachers/save
// Atomically saves & normalizes a teacher account into D1 master state, teachers slice, meta, and sync_delta_log.

import {
  D1Env,
  NO_STORE_HEADERS,
  ensureRealtimeSchema,
  buildEtag,
  normalizeTeacherServerRecord,
} from '../_syncHelper';

export async function onRequestPost(context: { request: Request; env: D1Env }) {
  const { request, env } = context;

  if (!env.DB) {
    return new Response(
      JSON.stringify({
        success: false,
        code: 'D1_UNAVAILABLE',
        message: 'Database cloud (Cloudflare D1) belum terhubung. Perubahan guru gagal disimpan ke cloud.',
      }),
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const rawTeacher: any = await request.json();
    if (!rawTeacher || typeof rawTeacher !== 'object' || !String(rawTeacher.nama || '').trim()) {
      return new Response(
        JSON.stringify({ success: false, message: 'Data guru (nama) wajib diisi.' }),
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    await ensureRealtimeSchema(env.DB);

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const normalized = normalizeTeacherServerRecord(rawTeacher, nowMs);
    normalized.updatedAt = nowIso;
    normalized.updatedAtMs = nowMs;

    let masterState: any = { version: 1, teachers: [], deletedIds: [] };
    let nextVersion = 2;

    const row = await env.DB.prepare('SELECT data, version FROM simantri_state WHERE id = ?').bind('master').first();
    if (row && row.data) {
      try {
        masterState = JSON.parse(row.data);
        nextVersion = (Number(row.version) || Number(masterState.version) || 1) + 1;
      } catch {}
    }

    const existingTeachers: any[] = Array.isArray(masterState.teachers) ? [...masterState.teachers] : [];
    const idx = existingTeachers.findIndex((t: any) => t && t.id === normalized.id);
    if (idx >= 0) {
      const merged = {
        ...existingTeachers[idx],
        ...normalized,
        id: existingTeachers[idx].id,
        updatedAt: nowIso,
        updatedAtMs: nowMs,
      };
      existingTeachers[idx] = merged;
    } else {
      existingTeachers.push(normalized);
    }

    masterState.teachers = existingTeachers;
    masterState.deletedIds = (Array.isArray(masterState.deletedIds) ? masterState.deletedIds : []).filter(
      (dId: string) => dId !== normalized.id
    );
    masterState.version = nextVersion;
    masterState.lastUpdated = nowIso;

    const txId = `tx_tch_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
    const deltaPayload = JSON.stringify({
      mode: 'delta',
      upserts: [existingTeachers.find((t: any) => t.id === normalized.id) || normalized],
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
      `).bind(JSON.stringify(existingTeachers), nextVersion, nowIso),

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
        VALUES (?, 'teachers', ?, 'PATCH', ?, NULL, 'cloud_admin', 'server', ?, ?, ?)
      `).bind(txId, normalized.id, deltaPayload, nextVersion, nowMs, nowIso),
    ]);

    const etag = buildEtag(nextVersion, nowMs);
    return new Response(
      JSON.stringify({
        success: true,
        message: 'Data akun guru berhasil disimpan dan disinkronkan ke cloud D1.',
        teacher: normalized,
        teachers: existingTeachers,
        version: nextVersion,
        updatedAtMs: nowMs,
        lastUpdated: nowIso,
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
        message: 'Gagal menyimpan akun guru di Cloudflare D1: ' + (err?.message || 'Error'),
      }),
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
