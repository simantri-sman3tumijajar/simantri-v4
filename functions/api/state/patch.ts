// Cloudflare Pages Function: /api/state/patch (POST)
// Micro-Delta Slice Updater with Idempotent txId, Field-Level LWW, & D1 Batch Persistence

import {
  D1Env,
  NO_STORE_HEADERS,
  ensureRealtimeSchema,
  buildEtag,
  applyServerSliceMutationWithLWW,
} from '../_syncHelper';

export async function onRequestPost(context: { request: Request; env: D1Env }) {
  const { request, env } = context;

  try {
    const payload: any = await request.json();
    const { slice, data, delta, entityId, action, metadata } = payload || {};

    if (!slice || (data === undefined && delta === undefined)) {
      return new Response(
        JSON.stringify({ success: false, message: 'Slice dan data/delta wajib disertakan.' }),
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const updatedAtMs = Math.max(
      Date.now(),
      Number(metadata?.updatedAtMs) || Number(metadata?.timestamp) || 0
    );
    const nowIso = new Date(updatedAtMs).toISOString();
    const txId = String(
      payload?.txId || metadata?.txId || metadata?.id || `tx_${updatedAtMs}_${Math.random().toString(36).slice(2, 8)}`
    );
    const deviceId = String(payload?.deviceId || metadata?.deviceId || 'remote');
    const tabId = String(payload?.tabId || metadata?.tabId || 'remote');
    const fieldTimestamps = payload?.fieldTimestamps || metadata?.fieldTimestamps;

    if (!env.DB) {
      return new Response(
        JSON.stringify({
          success: false,
          code: 'D1_UNAVAILABLE',
          message: 'Database cloud (Cloudflare D1) belum terhubung. Patch data gagal disimpan.',
        }),
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }

    let nextVersion = 2;

    if (env.DB) {
      await ensureRealtimeSchema(env.DB);

      // Idempotency check: prevent duplicate write if txId was already committed
      const existingTx = await env.DB.prepare(
        'SELECT version, updated_at_ms, updated_at FROM sync_delta_log WHERE tx_id = ?'
      ).bind(txId).first();

      if (existingTx) {
        const ver = Number(existingTx.version) || 1;
        const ms = Number(existingTx.updated_at_ms) || updatedAtMs;
        const etag = buildEtag(ver, ms);
        return new Response(
          JSON.stringify({
            success: true,
            deduplicated: true,
            slice,
            txId,
            version: ver,
            updatedAtMs: ms,
            lastUpdated: existingTx.updated_at || nowIso,
            etag,
          }),
          {
            status: 200,
            headers: {
              ...NO_STORE_HEADERS,
              ETag: etag,
              'X-Sync-Version': String(ver),
              'X-Sync-Timestamp-Ms': String(ms),
            },
          }
        );
      }

      // 1. Fetch current master state
      let masterState: any = {};
      const row = await env.DB.prepare('SELECT data, version FROM simantri_state WHERE id = ?').bind('master').first();
      if (row && row.data) {
        try {
          masterState = JSON.parse(row.data);
          nextVersion = (Number(row.version) || Number(masterState.version) || 1) + 1;
        } catch {}
      }

      // 2. Apply Field-Level LWW mutation
      applyServerSliceMutationWithLWW(masterState, slice, data, delta, updatedAtMs, txId, fieldTimestamps);
      if (slice === 'schoolInfo' && masterState.schoolInfo && typeof masterState.schoolInfo === 'object') {
        if (typeof masterState.schoolInfo.tahunAjaranAktif === 'string') {
          masterState.schoolInfo.tahunAjaranAktif = masterState.schoolInfo.tahunAjaranAktif
            .trim()
            .replace(/\s*[-\/]\s*/g, '/');
        }
        if (typeof masterState.schoolInfo.semesterAktif === 'string') {
          const lowSem = masterState.schoolInfo.semesterAktif.trim().toLowerCase();
          if (lowSem === 'genap' || lowSem === '2' || lowSem.includes('genap')) {
            masterState.schoolInfo.semesterAktif = 'Genap';
          } else if (lowSem === 'ganjil' || lowSem === '1' || lowSem.includes('ganjil')) {
            masterState.schoolInfo.semesterAktif = 'Ganjil';
          }
        }
      }
      masterState.version = nextVersion;
      masterState.lastUpdated = nowIso;

      // 3. Atomic D1 Batch: master state + slice snapshot + meta version + delta log
      const masterStr = JSON.stringify(masterState);
      const sliceSnapshotStr = JSON.stringify(masterState[slice] ?? data);
      const compactDeltaStr = JSON.stringify(delta || { mode: 'full', data });
      const fieldTsStr = fieldTimestamps ? JSON.stringify(fieldTimestamps) : null;

      await env.DB.batch([
        env.DB.prepare(`
          INSERT INTO simantri_state (id, data, version, updated_at)
          VALUES ('master', ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            data = excluded.data,
            version = excluded.version,
            updated_at = excluded.updated_at
        `).bind(masterStr, nextVersion, nowIso),

        env.DB.prepare(`
          INSERT INTO simantri_state (id, data, version, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            data = excluded.data,
            version = excluded.version,
            updated_at = excluded.updated_at
        `).bind(slice, sliceSnapshotStr, nextVersion, nowIso),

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
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
          txId,
          slice,
          entityId ? String(entityId) : null,
          String(action || 'PATCH'),
          compactDeltaStr,
          fieldTsStr,
          deviceId,
          tabId,
          nextVersion,
          updatedAtMs,
          nowIso
        ),
      ]);
    }

    const etag = buildEtag(nextVersion, updatedAtMs);
    return new Response(
      JSON.stringify({
        ok: true,
        success: true,
        slice,
        txId,
        version: nextVersion,
        updatedAtMs,
        lastUpdated: nowIso,
        etag,
        message: `Irisan ${slice} berhasil diperbarui di Cloudflare D1.`,
      }),
      {
        status: 200,
        headers: {
          ...NO_STORE_HEADERS,
          ETag: etag,
          'X-Sync-Version': String(nextVersion),
          'X-Sync-Timestamp-Ms': String(updatedAtMs),
        },
      }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ success: false, error: err?.message || 'Delta patch failed' }),
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
