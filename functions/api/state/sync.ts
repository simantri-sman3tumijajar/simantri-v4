// Cloudflare Pages Function: /api/state/sync (POST)

import { D1Env, NO_STORE_HEADERS, ensureRealtimeSchema } from '../_syncHelper';

export async function onRequestPost(context: { request: Request; env: D1Env }) {
  const { request, env } = context;

  try {
    const incoming: any = await request.json();
    if (!incoming || typeof incoming !== 'object') {
      return new Response(JSON.stringify({ success: false, message: 'Invalid payload' }), {
        status: 400,
        headers: NO_STORE_HEADERS,
      });
    }

    const nextVer = (Number(incoming.version) || 1) + 1;
    const nowIso = new Date().toISOString();
    incoming.version = nextVer;
    incoming.lastUpdated = nowIso;

    if (env.DB) {
      await ensureRealtimeSchema(env.DB);
      const jsonStr = JSON.stringify(incoming);
      await env.DB.batch([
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
      ]);
    }

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Data berhasil disinkronkan ke Cloudflare D1!',
        data: incoming,
        version: nextVer,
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
