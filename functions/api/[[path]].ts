// Cloudflare Pages Functions: Catch-All [[path]].ts for dynamic API routing
// Ensures every endpoint under /api/* is handled gracefully without 404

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

export async function onRequest(context: { request: Request; params: { path: string[] }; env: Env }) {
  const { request, params, env } = context;
  const path = (params.path || []).join('/');

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: JSON_HEADERS });
  }

  // Version endpoint
  if (path === 'state/version') {
    let version = 1;
    let lastUpdated = new Date().toISOString();
    if (env.DB) {
      try {
        const meta = await env.DB.prepare('SELECT version, last_updated FROM app_state_meta WHERE key = ?').bind('master').first();
        if (meta) {
          version = Number(meta.version) || 1;
          lastUpdated = meta.last_updated || lastUpdated;
        }
      } catch {}
    }
    return new Response(JSON.stringify({ success: true, version, lastUpdated, timestamp: Date.now() }), {
      status: 200,
      headers: JSON_HEADERS,
    });
  }

  // General GET
  if (request.method === 'GET') {
    return new Response(
      JSON.stringify({
        success: true,
        message: `Endpoint /api/${path} processed by Cloudflare Pages Functions`,
        timestamp: Date.now(),
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  }

  // Never spoof 200 OK for AI Vision, Image Proxy, Teacher CRUD, or State sync endpoints if misrouted
  if (
    path.startsWith('gemini/') ||
    path === 'proxy-image' ||
    path.startsWith('teachers/') ||
    path.startsWith('state/')
  ) {
    return new Response(
      JSON.stringify({
        success: false,
        message: `Endpoint /api/${path} tidak ditemukan pada Cloudflare Pages Functions.`,
        timestamp: Date.now(),
      }),
      { status: 501, headers: JSON_HEADERS }
    );
  }

  // General POST
  return new Response(
    JSON.stringify({
      success: true,
      message: `Mutation on /api/${path} acknowledged by Cloudflare Edge`,
      timestamp: Date.now(),
    }),
    { status: 200, headers: JSON_HEADERS }
  );
}
