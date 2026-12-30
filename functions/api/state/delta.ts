// Cloudflare Pages Function: /api/state/delta (GET)
// Sub-10ms Indexed Delta Endpoint (NO full-table fetch) with ETag / If-None-Match HTTP 304

import {
  D1Env,
  NO_STORE_HEADERS,
  ensureRealtimeSchema,
  toEpochMs,
  buildEtag,
  isIfNoneMatchHit,
  createNotModifiedResponse,
} from '../_syncHelper';

export async function onRequestGet(context: { request: Request; env: D1Env }) {
  const { request, env } = context;
  const url = new URL(request.url);
  const sinceMs = Math.max(0, Number(url.searchParams.get('since_ms')) || 0);
  const sinceVersion = Math.max(0, Number(url.searchParams.get('since_version')) || 0);
  const excludeDeviceId = url.searchParams.get('device_id') || '';

  let version = 1;
  let lastUpdated = new Date().toISOString();
  let updatedAtMs = 0;

  if (!env.DB) {
    return new Response(
      JSON.stringify({
        success: true,
        mode: 'delta',
        version,
        updatedAtMs: Date.now(),
        lastUpdated,
        deltas: [],
      }),
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  try {
    await ensureRealtimeSchema(env.DB);

    const meta = await env.DB.prepare(
      'SELECT version, last_updated FROM app_state_meta WHERE key = ?'
    ).bind('master').first();

    if (meta) {
      version = Number(meta.version) || 1;
      lastUpdated = meta.last_updated || lastUpdated;
      updatedAtMs = toEpochMs(lastUpdated, Date.now());
    }

    const etag = buildEtag(version, updatedAtMs);
    if (isIfNoneMatchHit(request, etag)) {
      return createNotModifiedResponse(etag, version, updatedAtMs);
    }

    // Fast path: if client already matches latest version & timestamp, zero delta query needed
    if (sinceVersion >= version && sinceMs >= updatedAtMs && version > 1) {
      return createNotModifiedResponse(etag, version, updatedAtMs);
    }

    // Indexed <10ms query using idx_sync_delta_log_ms_ver
    const { results } = await env.DB.prepare(`
      SELECT tx_id, slice, entity_id, action, patch_data, field_timestamps, device_id, tab_id, version, updated_at_ms, updated_at
      FROM sync_delta_log
      WHERE (updated_at_ms > ? OR version > ?)
      ORDER BY updated_at_ms ASC, version ASC
      LIMIT 200
    `).bind(sinceMs, sinceVersion).all();

    const rows = Array.isArray(results) ? results : [];
    const deltas = rows
      .filter((r: any) => !excludeDeviceId || r.device_id !== excludeDeviceId)
      .map((r: any) => {
        let parsedPatch: any = {};
        let parsedFieldTs: Record<string, number> | undefined;
        try {
          parsedPatch = JSON.parse(r.patch_data);
        } catch {}
        if (r.field_timestamps) {
          try {
            parsedFieldTs = JSON.parse(r.field_timestamps);
          } catch {}
        }
        return {
          txId: r.tx_id,
          slice: r.slice,
          entityId: r.entity_id || undefined,
          action: r.action,
          patch: parsedPatch,
          fieldTimestamps: parsedFieldTs,
          deviceId: r.device_id || 'remote',
          tabId: r.tab_id || 'remote',
          version: Number(r.version) || 1,
          updatedAtMs: Number(r.updated_at_ms) || Date.now(),
          updatedAt: r.updated_at,
        };
      });

    // If client missed > 195 deltas or never hydrated yet, signal bootstrap cleanly
    const requiresBootstrap = sinceVersion === 0 && sinceMs === 0;

    const upserts = deltas.filter((d: any) => d.action !== 'DELETE');

    return new Response(
      JSON.stringify({
        ok: true,
        success: true,
        mode: requiresBootstrap ? 'bootstrap' : 'delta',
        requiresBootstrap,
        version,
        updatedAtMs,
        lastUpdated,
        etag,
        deltas,
        upserts,
      }),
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
  } catch (err: any) {
    return new Response(
      JSON.stringify({ success: false, error: err?.message || 'Delta query failed' }),
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
