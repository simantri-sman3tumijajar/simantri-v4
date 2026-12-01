// Cloudflare Pages Function: Zero-Trust CBT Network & IP Verification (/api/cbt/network-verify)
// Evaluates Cloudflare edge headers (CF-Connecting-IP, CF-IPCountry, CF-Ray) for proxy/VPN anomalies.

const API_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0',
  'Access-Control-Allow-Origin': '*',
};

export async function onRequest(context: { request: Request }) {
  const { request } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: API_HEADERS });
  }

  const headers = request.headers;
  const cfIp = headers.get('cf-connecting-ip') || headers.get('x-real-ip') || '';
  const xForwardedFor = headers.get('x-forwarded-for') || '';
  const ipAddress = (cfIp || xForwardedFor.split(',')[0] || '0.0.0.0').trim();
  const country = (headers.get('cf-ipcountry') || 'ID').toUpperCase();
  const cfRay = headers.get('cf-ray') || '';
  const viaHeader = headers.get('via') || '';

  const reasons: string[] = [];

  if (country === 'T1') {
    reasons.push('Akses jaringan Tor exit-node (T1) terdeteksi.');
  } else if (country && country !== 'ID' && country !== 'XX') {
    reasons.push(`IP terdeteksi berasal dari luar Indonesia (${country} - indikasi VPN/Proxy).`);
  }

  if (viaHeader) {
    reasons.push('Header proxy perantara terdeteksi.');
  }

  const forwardHops = xForwardedFor
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (forwardHops.length > 2) {
    reasons.push('Terdeteksi rantai proxy berlapis pada koneksi.');
  }

  return new Response(
    JSON.stringify({
      success: true,
      ipAddress,
      country,
      cfRay,
      isSuspicious: reasons.length > 0,
      reasons,
      timestamp: Date.now(),
    }),
    {
      status: 200,
      headers: API_HEADERS,
    }
  );
}
