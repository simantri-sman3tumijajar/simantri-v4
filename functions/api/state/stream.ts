// Cloudflare Pages Function: /api/state/stream (GET - Server-Sent Events)
// Edge-Native SSE Stream pushing compact Delta Patches from D1 sync_delta_log with zero stale cache

import { D1Env, ensureRealtimeSchema, toEpochMs } from '../_syncHelper';

export async function onRequestGet(context: { request: Request; env: D1Env }) {
  const { request, env } = context;
  const url = new URL(request.url);

  let cursorMs = Math.max(
    0,
    Number(url.searchParams.get('since_ms')) ||
      Number(request.headers.get('Last-Event-ID')) ||
      Date.now()
  );
  let cursorVersion = Math.max(0, Number(url.searchParams.get('since_version')) || 0);
  const excludeDeviceId = url.searchParams.get('device_id') || '';

  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const safeEnqueue = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
        }
      };

      const closeStream = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {}
      };

      request.signal?.addEventListener('abort', closeStream);

      if (env.DB) {
        await ensureRealtimeSchema(env.DB);
      }

      // Inform EventSource to reconnect calmly in 2.5s after graceful Edge cycle
      safeEnqueue('retry: 2500\n');
      safeEnqueue(
        `data: ${JSON.stringify({
          type: 'CONNECTED',
          sinceMs: cursorMs,
          sinceVersion: cursorVersion,
          timestamp: Date.now(),
        })}\n\n`
      );

      // Edge SSE loop bounded safely within Worker wall-time (~22 seconds), sending heartbeats & instant deltas
      const startedAt = Date.now();
      const MAX_STREAM_MS = 22000;
      let lastHeartbeatAt = Date.now();

      while (!closed && Date.now() - startedAt < MAX_STREAM_MS) {
        if (env.DB) {
          try {
            const meta = await env.DB.prepare(
              'SELECT version, last_updated FROM app_state_meta WHERE key = ?'
            ).bind('master').first();

            const latestVer = Number(meta?.version) || 1;
            const latestMs = toEpochMs(meta?.last_updated, cursorMs);

            if (latestVer > cursorVersion || latestMs > cursorMs) {
              const { results } = await env.DB.prepare(`
                SELECT tx_id, slice, entity_id, action, patch_data, field_timestamps, device_id, tab_id, version, updated_at_ms, updated_at
                FROM sync_delta_log
                WHERE (updated_at_ms > ? OR version > ?)
                ORDER BY updated_at_ms ASC, version ASC
                LIMIT 50
              `).bind(cursorMs, cursorVersion).all();

              const rows = Array.isArray(results) ? results : [];
              for (const r of rows) {
                const rMs = Number(r.updated_at_ms) || Date.now();
                const rVer = Number(r.version) || latestVer;
                cursorMs = Math.max(cursorMs, rMs);
                cursorVersion = Math.max(cursorVersion, rVer);

                if (excludeDeviceId && r.device_id === excludeDeviceId) continue;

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

                safeEnqueue(`id: ${rMs}\n`);
                const eventType = r.slice === 'mobile_sync_uploaded' ? 'mobile_sync_uploaded' : 'DELTA_PATCH';
                safeEnqueue(
                  `data: ${JSON.stringify({
                    type: eventType,
                    txId: r.tx_id,
                    slice: r.slice,
                    entityId: r.entity_id || undefined,
                    roomCode: r.slice === 'mobile_sync_uploaded' ? r.entity_id || parsedPatch?.roomCode : undefined,
                    action: r.action,
                    patch: parsedPatch,
                    fieldTimestamps: parsedFieldTs,
                    deviceId: r.device_id || 'remote',
                    tabId: r.tab_id || 'remote',
                    version: rVer,
                    updatedAtMs: rMs,
                    lastUpdated: r.updated_at,
                  })}\n\n`
                );
              }

              // Advance cursors even if no log entry existed (e.g. full sync happened)
              if (rows.length === 0 && latestVer > cursorVersion) {
                cursorVersion = latestVer;
                cursorMs = Math.max(cursorMs, latestMs);
                safeEnqueue(
                  `data: ${JSON.stringify({
                    type: 'STATE_CHANGED',
                    version: latestVer,
                    updatedAtMs: latestMs,
                    lastUpdated: meta?.last_updated || new Date().toISOString(),
                  })}\n\n`
                );
              }
            }
          } catch {}
        }

        if (Date.now() - lastHeartbeatAt >= 15000) {
          safeEnqueue(': heartbeat\n\n');
          lastHeartbeatAt = Date.now();
        }

        await new Promise((resolve) => setTimeout(resolve, 1800));
      }

      if (!closed) {
        safeEnqueue(`data: ${JSON.stringify({ type: 'STREAM_CYCLE', timestamp: Date.now() })}\n\n`);
      }
      closeStream();
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
