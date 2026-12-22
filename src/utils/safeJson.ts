/**
 * Shared Safe JSON Response Parser for SiMantri
 * Prevents crashes like: `Unexpected token '<', "<!DOCTYPE "... is not valid JSON`
 * when an API endpoint returns HTML (SPA fallback, Cloudflare error page, proxy 502/503/404)
 * or an empty/malformed body.
 */

export interface SafeJsonResult<T = any> {
  ok: boolean;
  status: number;
  isHtml: boolean;
  data: T | null;
  error: string | null;
  rawText?: string;
}

export function looksLikeHtml(text: string, contentType = ''): boolean {
  if (!text) {
    return contentType.toLowerCase().includes('text/html');
  }
  const ct = contentType.toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) {
    return true;
  }
  const sample = text.trimStart().slice(0, 120).toLowerCase();
  return (
    sample.startsWith('<!doctype') ||
    sample.startsWith('<html') ||
    sample.startsWith('<head') ||
    sample.startsWith('<body') ||
    sample.startsWith('<?xml')
  );
}

/**
 * Safely reads and parses a Fetch Response as JSON.
 * Never throws `SyntaxError: Unexpected token '<'`.
 */
export async function safeParseJsonResponse<T = any>(
  res: Response,
  contextLabel = 'server'
): Promise<SafeJsonResult<T>> {
  const status = res.status;
  const contentType = res.headers.get('content-type') || '';

  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    return {
      ok: false,
      status,
      isHtml: false,
      data: null,
      error: `Gagal membaca respons dari ${contextLabel} (HTTP ${status}). Periksa koneksi internet Anda.`,
    };
  }

  if (looksLikeHtml(rawText, contentType)) {
    const statusInfo = status ? `HTTP ${status}` : 'tanpa status';
    const message =
      status === 404 || status === 405 || status === 501
        ? `Endpoint API tidak tersedia (${statusInfo}). Pastikan fungsi backend ter-deploy dengan benar.`
        : status >= 500
        ? `Server ${contextLabel} sedang mengalami gangguan (${statusInfo}). Silakan coba beberapa saat lagi.`
        : `Server mengembalikan halaman HTML, bukan data JSON (${statusInfo}). Kemungkinan route API belum aktif atau terhalang cache/proxy.`;
    return {
      ok: false,
      status,
      isHtml: true,
      data: null,
      error: message,
    };
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      ok: res.ok,
      status,
      isHtml: false,
      data: null,
      error: res.ok ? null : `Respons kosong dari ${contextLabel} (HTTP ${status}).`,
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as T;
    const serverMsg =
      parsed && typeof parsed === 'object' && ('message' in (parsed as any) || 'error' in (parsed as any))
        ? String((parsed as any).message || (parsed as any).error || '')
        : '';
    return {
      ok: res.ok,
      status,
      isHtml: false,
      data: parsed,
      error: res.ok ? null : serverMsg || `Permintaan gagal diproses (HTTP ${status}).`,
    };
  } catch {
    return {
      ok: false,
      status,
      isHtml: false,
      data: null,
      error: `Format respons ${contextLabel} tidak valid (HTTP ${status}). Silakan coba kembali.`,
    };
  }
}

/**
 * Convenience helper for endpoints expecting a JSON object with `{ success: boolean, ... }`.
 */
export async function safeFetchJson<T = any>(
  url: string,
  init?: RequestInit,
  contextLabel = 'server'
): Promise<SafeJsonResult<T>> {
  const mergedHeaders = new Headers(init?.headers || {});
  if (!mergedHeaders.has('Accept')) {
    mergedHeaders.set('Accept', 'application/json');
  }
  const res = await fetch(url, {
    ...init,
    headers: mergedHeaders,
  });
  return safeParseJsonResponse<T>(res, contextLabel);
}
