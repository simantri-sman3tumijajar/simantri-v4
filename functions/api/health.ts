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
      ok: true,
      status: 'ok',
      version: '4.0.0',
      service: 'simantri-cloudflare-pages-api',
      androidMinVersionCode: 1,
      androidLatestVersionCode: 210,
      androidLatestVersionName: '2.1.0',
      serverTime: Date.now(),
      timestamp: new Date().toISOString(),
    }),
    { status: 200, headers: JSON_HEADERS }
  );
}
