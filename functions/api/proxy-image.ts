// Cloudflare Pages Function: /api/proxy-image (GET)
// Safely proxies HTTPS images (e.g. https://iili.io/ouK1bzx.png) for A4 PDF embedding without browser CORS failures.

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
};

function jsonErr(message: string, status: number): Response {
  return new Response(JSON.stringify({ success: false, message }), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet(context: { request: Request }) {
  try {
    const reqUrl = new URL(context.request.url);
    const rawUrl = String(reqUrl.searchParams.get('url') || '').trim();
    if (!rawUrl) return jsonErr('Parameter url wajib diisi.', 400);

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return jsonErr('URL gambar tidak valid.', 400);
    }

    if (parsedUrl.protocol !== 'https:') {
      return jsonErr('Hanya protokol HTTPS yang diizinkan.', 400);
    }

    const host = parsedUrl.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '::1' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return jsonErr('Host tidak diizinkan.', 403);
    }

    const upstream = await fetch(parsedUrl.toString(), {
      headers: { Accept: 'image/*,*/*;q=0.8' },
    });
    if (!upstream.ok) {
      return jsonErr('Gagal mengambil gambar dari server asal.', upstream.status);
    }

    const contentType = upstream.headers.get('content-type') || '';
    if (!contentType.toLowerCase().startsWith('image/')) {
      return jsonErr('Respons bukan berkas gambar yang valid.', 415);
    }

    const arrayBuf = await upstream.arrayBuffer();
    if (arrayBuf.byteLength > 6 * 1024 * 1024) {
      return jsonErr('Ukuran gambar melebihi batas 6MB.', 413);
    }

    return new Response(arrayBuf, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400',
        ...CORS_HEADERS,
      },
    });
  } catch (err: any) {
    return jsonErr(err?.message || 'Gagal memproksi gambar.', 500);
  }
}
