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
    const incomingId = rawTeacher.id ? String(rawTeacher.id).trim() : '';
    const idx = incomingId ? existingTeachers.findIndex((t: any) => t && t.id === incomingId) : -1;

    let savedTeacher: any;
    if (idx >= 0) {
      const existing = existingTeachers[idx];
      // Non-destructive merge: only apply keys explicitly sent (avoid wiping omitted fields with empty defaults)
      const cleanIncoming: Record<string, any> = {};
      for (const [k, v] of Object.entries(rawTeacher)) {
        if (v !== undefined) {
          cleanIncoming[k] = v;
        }
      }
      // Preserve password when omitted or blank on partial updates (e.g. photo update from Android)
      if (cleanIncoming.password === undefined || String(cleanIncoming.password).trim() === '') {
        cleanIncoming.password = existing.password;
      }
      const mergedRaw = {
        ...existing,
        ...cleanIncoming,
        id: existing.id,
        updatedAt: nowIso,
        updatedAtMs: nowMs,
      };
      savedTeacher = normalizeTeacherServerRecord(mergedRaw, nowMs);
      savedTeacher.updatedAt = nowIso;
      savedTeacher.updatedAtMs = nowMs;
      if (cleanIncoming.fotoUrl !== undefined) {
        savedTeacher.fotoUrl = String(cleanIncoming.fotoUrl || '');
        savedTeacher.fotoUpdatedAt = Number(cleanIncoming.fotoUpdatedAt) || nowMs;
      } else if (existing.fotoUrl !== undefined) {
        savedTeacher.fotoUrl = existing.fotoUrl;
        if (existing.fotoUpdatedAt !== undefined) savedTeacher.fotoUpdatedAt = existing.fotoUpdatedAt;
      }
      existingTeachers[idx] = savedTeacher;
    } else {
      savedTeacher = normalizeTeacherServerRecord(rawTeacher, nowMs);
      savedTeacher.updatedAt = nowIso;
      savedTeacher.updatedAtMs = nowMs;
      if (rawTeacher.fotoUrl !== undefined) {
        savedTeacher.fotoUrl = String(rawTeacher.fotoUrl || '');
        savedTeacher.fotoUpdatedAt = Number(rawTeacher.fotoUpdatedAt) || nowMs;
      }
      existingTeachers.push(savedTeacher);
    }

    masterState.teachers = existingTeachers;
    masterState.deletedIds = (Array.isArray(masterState.deletedIds) ? masterState.deletedIds : []).filter(
      (dId: string) => dId !== savedTeacher.id
    );
    masterState.version = nextVersion;
    masterState.lastUpdated = nowIso;

    const txId = `tx_tch_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
    const deltaPayload = JSON.stringify({
      mode: 'delta',
      upserts: [savedTeacher],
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
      `).bind(txId, savedTeacher.id, deltaPayload, nextVersion, nowMs, nowIso),
    ]);

    const etag = buildEtag(nextVersion, nowMs);
    return new Response(
      JSON.stringify({
        ok: true,
        success: true,
        message: 'Data akun guru berhasil disimpan dan disinkronkan ke cloud D1.',
        teacher: savedTeacher,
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
