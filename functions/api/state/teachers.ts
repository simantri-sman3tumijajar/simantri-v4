// Cloudflare Pages Function: GET /api/state/teachers
// Ultra-fast lightweight live cloud read for Portal GTK / Admin login verification.
// Never returns stale cache or fake empty 200 when D1 is unavailable.

import {
  D1Env,
  NO_STORE_HEADERS,
  ensureRealtimeSchema,
  toEpochMs,
  normalizeTeacherServerRecord,
} from '../_syncHelper';

export async function onRequestGet(context: { request: Request; env: D1Env }) {
  const { env } = context;

  if (!env.DB) {
    return new Response(
      JSON.stringify({
        success: false,
        code: 'D1_UNAVAILABLE',
        message: 'Database cloud (Cloudflare D1) belum terhubung pada deployment ini.',
      }),
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    await ensureRealtimeSchema(env.DB);

    const row = await env.DB.prepare(
      'SELECT data, version, updated_at FROM simantri_state WHERE id = ?'
    ).bind('master').first();

    if (!row || !row.data) {
      // Check if teachers slice row exists independently
      const sliceRow = await env.DB.prepare(
        'SELECT data, version, updated_at FROM simantri_state WHERE id = ?'
      ).bind('teachers').first();

      if (sliceRow && sliceRow.data) {
        const teachersRaw = JSON.parse(sliceRow.data);
        const teachers = Array.isArray(teachersRaw)
          ? teachersRaw.map((t: any) => normalizeTeacherServerRecord(t))
          : [];
        const version = Number(sliceRow.version) || 1;
        const lastUpdated = sliceRow.updated_at || new Date().toISOString();
        return new Response(
          JSON.stringify({
            success: true,
            source: 'd1_slice',
            teachers,
            studentGuards: [],
            version,
            lastUpdated,
            updatedAtMs: toEpochMs(lastUpdated, Date.now()),
          }),
          { status: 200, headers: NO_STORE_HEADERS }
        );
      }

      return new Response(
        JSON.stringify({
          success: true,
          source: 'd1_empty',
          teachers: [],
          studentGuards: [],
          version: 1,
          lastUpdated: new Date().toISOString(),
          updatedAtMs: Date.now(),
        }),
        { status: 200, headers: NO_STORE_HEADERS }
      );
    }

    const parsed = JSON.parse(row.data);
    const teachers = Array.isArray(parsed.teachers)
      ? parsed.teachers.map((t: any) => normalizeTeacherServerRecord(t))
      : [];

    // Lightweight minimal student identity list for cross-portal student login blocking
    const studentGuards = Array.isArray(parsed.students)
      ? parsed.students.map((s: any) => ({
          id: s?.id,
          nisn: s?.nisn ? String(s.nisn).trim() : '',
          examUsername: s?.examUsername ? String(s.examUsername).trim().toLowerCase() : '',
          nama: s?.nama ? String(s.nama).trim().toLowerCase() : '',
        }))
      : [];

    const version = Number(row.version) || Number(parsed.version) || 1;
    const lastUpdated = row.updated_at || parsed.lastUpdated || new Date().toISOString();
    const updatedAtMs = toEpochMs(lastUpdated, Date.now());

    return new Response(
      JSON.stringify({
        ok: true,
        success: true,
        source: 'd1_master',
        teachers,
        studentGuards,
        version,
        lastUpdated,
        updatedAtMs,
      }),
      {
        status: 200,
        headers: {
          ...NO_STORE_HEADERS,
          'X-Sync-Version': String(version),
          'X-Sync-Timestamp-Ms': String(updatedAtMs),
        },
      }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({
        success: false,
        code: 'D1_READ_ERROR',
        message: 'Gagal membaca data Master Guru dari cloud D1: ' + (err?.message || 'Error'),
      }),
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }
}
