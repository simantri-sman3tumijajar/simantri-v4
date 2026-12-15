// Cloudflare Pages Functions Global Middleware for /api/*
// Enforces strict anti-caching, ETag/If-None-Match 304 pass-through, SSE streaming, and CORS

export async function onRequest(context: { request: Request; next: () => Promise<Response> }) {
  const { request, next } = context;

  // Handle CORS Preflight
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers':
          'Content-Type, Authorization, Accept, Cache-Control, Pragma, X-Requested-With, If-None-Match, Last-Event-ID',
        'Access-Control-Expose-Headers': 'ETag, X-Sync-Version, X-Sync-Timestamp-Ms',
        'Access-Control-Max-Age': '86400',
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0',
      },
    });
  }

  try {
    const response = await next();
    const newHeaders = new Headers(response.headers);

    // Mandatory Anti-Caching Headers to prevent Cloudflare CDN and browser stale caching
    newHeaders.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    newHeaders.set('Pragma', 'no-cache');
    newHeaders.set('Expires', '0');
    newHeaders.set('Access-Control-Allow-Origin', '*');
    newHeaders.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    newHeaders.set(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, Accept, Cache-Control, Pragma, X-Requested-With, If-None-Match, Last-Event-ID'
    );
    newHeaders.set('Access-Control-Expose-Headers', 'ETag, X-Sync-Version, X-Sync-Timestamp-Ms');

    const isNullBodyStatus = response.status === 204 || response.status === 205 || response.status === 304;

    return new Response(isNullBodyStatus ? null : response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: newHeaders,
    });
  } catch (err: any) {
    return new Response(
      JSON.stringify({
        success: false,
        message: err?.message || 'Internal Cloudflare Pages Function error',
        error: err?.message || 'Internal Cloudflare Pages Function error',
      }),
      {
        status: 500,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0',
          'Access-Control-Allow-Origin': '*',
        },
      }
    );
  }
}
