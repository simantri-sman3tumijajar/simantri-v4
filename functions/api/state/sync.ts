// Cloudflare Pages Function: /api/state/sync (POST)

interface Env {
  DB?: any;
}

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0',
  'Access-Control-Allow-Origin': '*',
};

export async function onRequestPost(context: { request: Request; env: Env }) {
  const { request, env } = context;

  try {
    const incoming: any = await request.json();
    if (!incoming || typeof incoming !== 'object') {
      return new Response(JSON.stringify({ success: false, message: 'Invalid payload' }), {
        status: 400,
        headers: JSON_HEADERS,
      });
    }

    const nextVer = (Number(incoming.version) || 1) + 1;
    const nowIso = new Date().toISOString();
    incoming.version = nextVer;
    incoming.lastUpdated = nowIso;

    if (env.DB) {
      const jsonStr = JSON.stringify(incoming);
      await env.DB.prepare(`
        INSERT INTO simantri_state (id, data, version, updated_at)
        VALUES ('master', ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          data = excluded.data,
          version = excluded.version,
          updated_at = excluded.updated_at
      `).bind(jsonStr, nextVer, nowIso).run();

      await env.DB.prepare(`
        INSERT INTO app_state_meta (key, version, last_updated)
        VALUES ('master', ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          version = excluded.version,
          last_updated = excluded.last_updated
      `).bind(nextVer, nowIso).run().catch(() => {});
    }

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Data berhasil disinkronkan ke Cloudflare D1!',
        data: incoming,
        version: nextVer,
        lastUpdated: nowIso,
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ success: false, error: err?.message || 'Sync error' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
}
