// Cloudflare Pages Function: /api/health (GET)

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0',
  'Access-Control-Allow-Origin': '*',
};

export async function onRequestGet() {
  return new Response(
    JSON.stringify({
      status: 'ok',
      version: '4.0.0',
      service: 'simantri-cloudflare-pages-api',
      serverTime: Date.now(),
      timestamp: new Date().toISOString(),
    }),
    { status: 200, headers: JSON_HEADERS }
  );
}
