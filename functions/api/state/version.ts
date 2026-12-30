// Cloudflare Pages Function: /api/state/version (GET)
// Ultra-lightweight endpoint (< 100 bytes) with ETag / If-None-Match (HTTP 304) & Strict No-Store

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

  let version = 1;
  let lastUpdated = new Date().toISOString();
  let updatedAtMs = Date.now();

  if (env.DB) {
    try {
      await ensureRealtimeSchema(env.DB);
      const meta = await env.DB.prepare(
        'SELECT version, last_updated FROM app_state_meta WHERE key = ?'
      ).bind('master').first();

      if (meta) {
        version = Number(meta.version) || 1;
        lastUpdated = meta.last_updated || lastUpdated;
        updatedAtMs = toEpochMs(lastUpdated, updatedAtMs);
      } else {
        const row = await env.DB.prepare(
          'SELECT version, updated_at FROM simantri_state WHERE id = ?'
        ).bind('master').first();
        if (row) {
          version = Number(row.version) || 1;
          lastUpdated = row.updated_at || lastUpdated;
          updatedAtMs = toEpochMs(lastUpdated, updatedAtMs);
        }
      }
    } catch (err: any) {
      console.warn('[D1 Version Query Notice]:', err?.message);
    }
  }

  const etag = buildEtag(version, updatedAtMs);
  if (isIfNoneMatchHit(request, etag)) {
    return createNotModifiedResponse(etag, version, updatedAtMs);
  }

  return new Response(
    JSON.stringify({
      ok: true,
      success: true,
      version,
      lastUpdated,
      updatedAtMs,
      etag,
      timestamp: Date.now(),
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
}
