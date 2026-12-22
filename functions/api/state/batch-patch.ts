// Cloudflare Pages Function: /api/state/batch-patch (POST)
// High-Throughput Coalesced Offline Queue Drain & Multi-Slice Field-Level LWW Transaction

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
    const items: any[] = Array.isArray(payload?.items) ? payload.items : [];

    if (items.length === 0) {
      return new Response(
        JSON.stringify({ success: true, processedCount: 0, version: 1, updatedAtMs: Date.now() }),
        { status: 200, headers: NO_STORE_HEADERS }
      );
    }

    if (!env.DB) {
      return new Response(
        JSON.stringify({
          success: false,
          code: 'D1_UNAVAILABLE',
          message: 'Database cloud (Cloudflare D1) belum terhubung. Batch patch gagal disimpan.',
        }),
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let nextVersion = 2;

    if (env.DB) {
      await ensureRealtimeSchema(env.DB);

      let masterState: any = {};
      const row = await env.DB.prepare('SELECT data, version FROM simantri_state WHERE id = ?').bind('master').first();
      if (row && row.data) {
        try {
          masterState = JSON.parse(row.data);
          nextVersion = Number(row.version) || Number(masterState.version) || 1;
        } catch {}
      }

      const statements: any[] = [];
      const touchedSlices = new Set<string>();
      let appliedCount = 0;

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const slice = item?.slice;
        const data = item?.data;
        const delta = item?.delta;
        if (!slice || (data === undefined && delta === undefined)) continue;

        const itemMs = Math.max(nowMs, Number(item.updatedAtMs) || Number(item.timestamp) || nowMs);
        const itemIso = new Date(itemMs).toISOString();
        const txId = String(item.txId || item.id || `tx_batch_${itemMs}_${i}`);

        // Idempotent check per item
        const alreadyDone = await env.DB.prepare('SELECT 1 FROM sync_delta_log WHERE tx_id = ?').bind(txId).first();
        if (alreadyDone) continue;

        nextVersion += 1;
        appliedCount += 1;
        touchedSlices.add(slice);

        applyServerSliceMutationWithLWW(
          masterState,
          slice,
          data,
          delta,
          itemMs,
          txId,
          item.fieldTimestamps
        );

        const compactDeltaStr = JSON.stringify(delta || { mode: 'full', data });
        const fieldTsStr = item.fieldTimestamps ? JSON.stringify(item.fieldTimestamps) : null;

        statements.push(
          env.DB.prepare(`
            INSERT OR IGNORE INTO sync_delta_log
              (tx_id, slice, entity_id, action, patch_data, field_timestamps, device_id, tab_id, version, updated_at_ms, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).bind(
            txId,
            slice,
            item.entityId ? String(item.entityId) : null,
            String(item.action || 'PATCH'),
            compactDeltaStr,
            fieldTsStr,
            String(item.deviceId || 'remote'),
            String(item.tabId || 'remote'),
            nextVersion,
            itemMs,
            itemIso
          )
        );
      }

      if (appliedCount > 0) {
        masterState.version = nextVersion;
        masterState.lastUpdated = nowIso;

        statements.push(
          env.DB.prepare(`
            INSERT INTO simantri_state (id, data, version, updated_at)
            VALUES ('master', ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              data = excluded.data,
              version = excluded.version,
              updated_at = excluded.updated_at
          `).bind(JSON.stringify(masterState), nextVersion, nowIso),

          env.DB.prepare(`
            INSERT INTO app_state_meta (key, version, last_updated)
            VALUES ('master', ?, ?)
            ON CONFLICT(key) DO UPDATE SET
              version = excluded.version,
              last_updated = excluded.last_updated
          `).bind(nextVersion, nowIso)
        );

        touchedSlices.forEach((sl) => {
          if (masterState[sl] !== undefined) {
            statements.push(
              env.DB.prepare(`
                INSERT INTO simantri_state (id, data, version, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                  data = excluded.data,
                  version = excluded.version,
                  updated_at = excluded.updated_at
              `).bind(sl, JSON.stringify(masterState[sl]), nextVersion, nowIso)
            );
          }
        });

        await env.DB.batch(statements);
      }
    }

    const etag = buildEtag(nextVersion, nowMs);
    return new Response(
      JSON.stringify({
        success: true,
        processedCount: items.length,
        version: nextVersion,
        updatedAtMs: nowMs,
        lastUpdated: nowIso,
        etag,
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
      JSON.stringify({ success: false, error: err?.message || 'Batch patch failed' }),
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
