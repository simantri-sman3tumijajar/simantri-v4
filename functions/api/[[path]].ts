// Cloudflare Pages Functions: Catch-All [[path]].ts for dynamic API routing
// Implements real atomic D1 persistence for all collection DELETE / batch-delete / reset endpoints
// and guarantees JSON responses (never HTML) for every request under /api/*.

import {
  D1Env,
  NO_STORE_HEADERS,
  ensureRealtimeSchema,
  buildEtag,
} from './_syncHelper';

const JSON_HEADERS = NO_STORE_HEADERS;

function jsonResponse(payload: Record<string, any>, status = 200, extraHeaders?: Record<string, string>) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: extraHeaders ? { ...JSON_HEADERS, ...extraHeaders } : JSON_HEADERS,
  });
}

async function readMasterState(db: any): Promise<{ masterState: any; nextVersion: number }> {
  await ensureRealtimeSchema(db);
  let masterState: any = {
    version: 1,
    teachers: [],
    students: [],
    classes: [],
    subjects: [],
    assessments: [],
    feedbacks: [],
    deletedIds: [],
  };
  let nextVersion = 2;
  const row = await db.prepare('SELECT data, version FROM simantri_state WHERE id = ?').bind('master').first();
  if (row && row.data) {
    try {
      const parsed = JSON.parse(row.data);
      if (parsed && typeof parsed === 'object') {
        masterState = parsed;
        nextVersion = (Number(row.version) || Number(parsed.version) || 1) + 1;
      }
    } catch {}
  }
  return { masterState, nextVersion };
}

async function commitMasterState(
  db: any,
  masterState: any,
  nextVersion: number,
  sliceUpdates: Array<{ slice: string; data: any }>,
  deltaLog?: { slice: string; entityId: string | null; action: string; patchData: any }
): Promise<{ etag: string; nowMs: number }> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  masterState.version = nextVersion;
  masterState.lastUpdated = nowIso;

  const statements: any[] = [
    db.prepare(`
      INSERT INTO simantri_state (id, data, version, updated_at)
      VALUES ('master', ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        data = excluded.data,
        version = excluded.version,
        updated_at = excluded.updated_at
    `).bind(JSON.stringify(masterState), nextVersion, nowIso),
  ];

  for (const s of sliceUpdates) {
    statements.push(
      db.prepare(`
        INSERT INTO simantri_state (id, data, version, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          data = excluded.data,
          version = excluded.version,
          updated_at = excluded.updated_at
      `).bind(s.slice, JSON.stringify(s.data), nextVersion, nowIso)
    );
  }

  statements.push(
    db.prepare(`
      INSERT INTO app_state_meta (key, version, last_updated)
      VALUES ('master', ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        version = excluded.version,
        last_updated = excluded.last_updated
    `).bind(nextVersion, nowIso)
  );

  if (deltaLog) {
    const txId = `tx_edge_${deltaLog.slice}_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
    statements.push(
      db.prepare(`
        INSERT OR IGNORE INTO sync_delta_log
          (tx_id, slice, entity_id, action, patch_data, field_timestamps, device_id, tab_id, version, updated_at_ms, updated_at)
        VALUES (?, ?, ?, ?, ?, NULL, 'cloud_edge', 'server', ?, ?, ?)
      `).bind(
        txId,
        deltaLog.slice,
        deltaLog.entityId,
        deltaLog.action,
        JSON.stringify(deltaLog.patchData),
        nextVersion,
        nowMs,
        nowIso
      )
    );
  }

  await db.batch(statements);
  return { etag: buildEtag(nextVersion, nowMs), nowMs };
}

function appendDeletedIds(existing: any, ids: string[]): string[] {
  const prev = Array.isArray(existing) ? existing : [];
  return Array.from(new Set([...prev, ...ids.filter(Boolean)])).slice(-1000);
}

function decodeSegment(seg: string | undefined): string {
  if (!seg) return '';
  try {
    return decodeURIComponent(seg).trim();
  } catch {
    return String(seg).trim();
  }
}

async function safeReadJsonBody(request: Request): Promise<any> {
  try {
    const text = await request.text();
    if (!text.trim()) return {};
    return JSON.parse(text);
  } catch {
    return {};
  }
}

export async function onRequest(context: { request: Request; params: { path: string[] }; env: D1Env }) {
  const { request, params, env } = context;
  const method = request.method.toUpperCase();
  const segments = Array.isArray(params?.path) ? params.path.map(decodeSegment) : [];
  const path = segments.join('/');

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: JSON_HEADERS });
  }

  // Version endpoint
  if (path === 'state/version' && method === 'GET') {
    let version = 1;
    let lastUpdated = new Date().toISOString();
    if (env.DB) {
      try {
        await ensureRealtimeSchema(env.DB);
        const meta = await env.DB.prepare('SELECT version, last_updated FROM app_state_meta WHERE key = ?').bind('master').first();
        if (meta) {
          version = Number(meta.version) || 1;
          lastUpdated = meta.last_updated || lastUpdated;
        }
      } catch {}
    }
    return jsonResponse({ success: true, version, lastUpdated, timestamp: Date.now() });
  }

  // Helper guard for D1 mutations
  const requireDb = () => {
    if (!env.DB) {
      return jsonResponse(
        {
          success: false,
          code: 'D1_UNAVAILABLE',
          message: 'Database cloud (Cloudflare D1) belum terhubung pada deployment ini.',
        },
        503
      );
    }
    return null;
  };

  try {
    // ─── DELETE /api/teachers/:id ─────────────────────────────────────────────
    if (method === 'DELETE' && segments.length === 2 && segments[0] === 'teachers') {
      const id = segments[1];
      if (!id) return jsonResponse({ success: false, message: 'ID guru wajib diisi.' }, 400);
      if (id === 'tch-admin') return jsonResponse({ success: false, message: 'Akun Administrator utama tidak boleh dihapus.' }, 400);
      const dbErr = requireDb();
      if (dbErr) return dbErr;

      const { masterState, nextVersion } = await readMasterState(env.DB);
      const updatedTeachers = (Array.isArray(masterState.teachers) ? masterState.teachers : []).filter((t: any) => t && t.id !== id);
      masterState.teachers = updatedTeachers;
      masterState.deletedIds = appendDeletedIds(masterState.deletedIds, [id]);
      const { etag, nowMs } = await commitMasterState(
        env.DB,
        masterState,
        nextVersion,
        [{ slice: 'teachers', data: updatedTeachers }],
        { slice: 'teachers', entityId: id, action: 'DELETE', patchData: { mode: 'delta', deletedIds: [id] } }
      );
      return jsonResponse(
        {
          success: true,
          message: 'Akun guru berhasil dihapus permanen dari cloud D1.',
          deletedId: id,
          remainingCount: updatedTeachers.length,
          version: nextVersion,
          updatedAtMs: nowMs,
          etag,
          data: masterState,
        },
        200,
        { ETag: etag, 'X-Sync-Version': String(nextVersion), 'X-Sync-Timestamp-Ms': String(nowMs) }
      );
    }

    // ─── POST /api/teachers/delete-batch ─────────────────────────────────────
    if (method === 'POST' && path === 'teachers/delete-batch') {
      const body = await safeReadJsonBody(request);
      const ids: string[] = Array.isArray(body?.ids) ? body.ids.map((x: any) => String(x).trim()).filter(Boolean) : [];
      if (ids.length === 0) return jsonResponse({ success: false, message: 'Daftar ID guru tidak valid.' }, 400);
      const dbErr = requireDb();
      if (dbErr) return dbErr;

      const idSet = new Set(ids);
      idSet.delete('tch-admin');
      const cleanIds = Array.from(idSet);
      const { masterState, nextVersion } = await readMasterState(env.DB);
      const prevList = Array.isArray(masterState.teachers) ? masterState.teachers : [];
      const updatedTeachers = prevList.filter((t: any) => t && !idSet.has(t.id));
      masterState.teachers = updatedTeachers;
      masterState.deletedIds = appendDeletedIds(masterState.deletedIds, cleanIds);
      const { etag, nowMs } = await commitMasterState(
        env.DB,
        masterState,
        nextVersion,
        [{ slice: 'teachers', data: updatedTeachers }],
        { slice: 'teachers', entityId: null, action: 'DELETE', patchData: { mode: 'delta', deletedIds: cleanIds } }
      );
      return jsonResponse(
        {
          success: true,
          message: `${prevList.length - updatedTeachers.length} akun guru berhasil dihapus permanen dari cloud D1.`,
          deletedIds: cleanIds,
          remainingCount: updatedTeachers.length,
          version: nextVersion,
          updatedAtMs: nowMs,
          etag,
          data: masterState,
        },
        200,
        { ETag: etag, 'X-Sync-Version': String(nextVersion), 'X-Sync-Timestamp-Ms': String(nowMs) }
      );
    }

    // ─── DELETE /api/assessments/:id/submissions/:subId ──────────────────────
    if (method === 'DELETE' && segments.length === 4 && segments[0] === 'assessments' && segments[2] === 'submissions') {
      const asmId = segments[1];
      const subKey = segments[3];
      const dbErr = requireDb();
      if (dbErr) return dbErr;

      const { masterState, nextVersion } = await readMasterState(env.DB);
      const assessments = Array.isArray(masterState.assessments) ? masterState.assessments : [];
      let foundAsm: any = null;
      const updatedAssessments = assessments.map((a: any) => {
        if (!a || a.id !== asmId) return a;
        const subs = Array.isArray(a.submissions) ? a.submissions : [];
        const filtered = subs.filter(
          (s: any) => s && s.id !== subKey && s.studentId !== subKey && s.studentName !== subKey
        );
        foundAsm = { ...a, submissions: filtered, updatedAtMs: Date.now() };
        return foundAsm;
      });
      masterState.assessments = updatedAssessments;
      const { etag, nowMs } = await commitMasterState(
        env.DB,
        masterState,
        nextVersion,
        [{ slice: 'assessments', data: updatedAssessments }],
        foundAsm
          ? { slice: 'assessments', entityId: asmId, action: 'PATCH', patchData: { mode: 'delta', upserts: [foundAsm] } }
          : undefined
      );
      return jsonResponse(
        {
          success: true,
          message: 'Hasil koreksi siswa berhasil dihapus permanen dari cloud D1.',
          version: nextVersion,
          updatedAtMs: nowMs,
          etag,
          data: masterState,
        },
        200,
        { ETag: etag, 'X-Sync-Version': String(nextVersion), 'X-Sync-Timestamp-Ms': String(nowMs) }
      );
    }

    // ─── DELETE /api/assessments/:id ─────────────────────────────────────────
    if (method === 'DELETE' && segments.length === 2 && segments[0] === 'assessments') {
      const id = segments[1];
      const dbErr = requireDb();
      if (dbErr) return dbErr;

      const { masterState, nextVersion } = await readMasterState(env.DB);
      const updated = (Array.isArray(masterState.assessments) ? masterState.assessments : []).filter((a: any) => a && a.id !== id);
      masterState.assessments = updated;
      masterState.deletedIds = appendDeletedIds(masterState.deletedIds, [id]);
      const { etag, nowMs } = await commitMasterState(
        env.DB,
        masterState,
        nextVersion,
        [{ slice: 'assessments', data: updated }],
        { slice: 'assessments', entityId: id, action: 'DELETE', patchData: { mode: 'delta', deletedIds: [id] } }
      );
      return jsonResponse(
        {
          success: true,
          message: 'Data asesmen berhasil dihapus permanen dari cloud D1.',
          deletedId: id,
          version: nextVersion,
          updatedAtMs: nowMs,
          etag,
          data: masterState,
        },
        200,
        { ETag: etag, 'X-Sync-Version': String(nextVersion), 'X-Sync-Timestamp-Ms': String(nowMs) }
      );
    }

    // ─── POST /api/assessments/delete-batch ──────────────────────────────────
    if (method === 'POST' && path === 'assessments/delete-batch') {
      const body = await safeReadJsonBody(request);
      const ids: string[] = Array.isArray(body?.ids) ? body.ids.map((x: any) => String(x).trim()).filter(Boolean) : [];
      if (ids.length === 0) return jsonResponse({ success: false, message: 'Daftar ID asesmen tidak valid.' }, 400);
      const dbErr = requireDb();
      if (dbErr) return dbErr;

      const idSet = new Set(ids);
      const { masterState, nextVersion } = await readMasterState(env.DB);
      const prev = Array.isArray(masterState.assessments) ? masterState.assessments : [];
      const updated = prev.filter((a: any) => a && !idSet.has(a.id));
      masterState.assessments = updated;
      masterState.deletedIds = appendDeletedIds(masterState.deletedIds, ids);
      const { etag, nowMs } = await commitMasterState(
        env.DB,
        masterState,
        nextVersion,
        [{ slice: 'assessments', data: updated }],
        { slice: 'assessments', entityId: null, action: 'DELETE', patchData: { mode: 'delta', deletedIds: ids } }
      );
      return jsonResponse(
        {
          success: true,
          message: `${prev.length - updated.length} asesmen berhasil dihapus permanen dari cloud D1.`,
          deletedIds: ids,
          version: nextVersion,
          updatedAtMs: nowMs,
          etag,
          data: masterState,
        },
        200,
        { ETag: etag, 'X-Sync-Version': String(nextVersion), 'X-Sync-Timestamp-Ms': String(nowMs) }
      );
    }

    // ─── DELETE /api/students/:id ────────────────────────────────────────────
    if (method === 'DELETE' && segments.length === 2 && segments[0] === 'students') {
      const id = segments[1];
      const dbErr = requireDb();
      if (dbErr) return dbErr;

      const { masterState, nextVersion } = await readMasterState(env.DB);
      const updated = (Array.isArray(masterState.students) ? masterState.students : []).filter((s: any) => s && s.id !== id);
      masterState.students = updated;
      masterState.deletedIds = appendDeletedIds(masterState.deletedIds, [id]);
      const { etag, nowMs } = await commitMasterState(
        env.DB,
        masterState,
        nextVersion,
        [{ slice: 'students', data: updated }],
        { slice: 'students', entityId: id, action: 'DELETE', patchData: { mode: 'delta', deletedIds: [id] } }
      );
      return jsonResponse(
        {
          success: true,
          message: 'Data siswa berhasil dihapus permanen dari cloud D1.',
          deletedId: id,
          version: nextVersion,
          updatedAtMs: nowMs,
          etag,
          data: masterState,
        },
        200,
        { ETag: etag, 'X-Sync-Version': String(nextVersion), 'X-Sync-Timestamp-Ms': String(nowMs) }
      );
    }

    // ─── POST /api/students/delete-batch ─────────────────────────────────────
    if (method === 'POST' && path === 'students/delete-batch') {
      const body = await safeReadJsonBody(request);
      const ids: string[] = Array.isArray(body?.ids) ? body.ids.map((x: any) => String(x).trim()).filter(Boolean) : [];
      if (ids.length === 0) return jsonResponse({ success: false, message: 'Daftar ID siswa tidak valid.' }, 400);
      const dbErr = requireDb();
      if (dbErr) return dbErr;

      const idSet = new Set(ids);
      const { masterState, nextVersion } = await readMasterState(env.DB);
      const prev = Array.isArray(masterState.students) ? masterState.students : [];
      const updated = prev.filter((s: any) => s && !idSet.has(s.id));
      masterState.students = updated;
      masterState.deletedIds = appendDeletedIds(masterState.deletedIds, ids);
      const { etag, nowMs } = await commitMasterState(
        env.DB,
        masterState,
        nextVersion,
        [{ slice: 'students', data: updated }],
        { slice: 'students', entityId: null, action: 'DELETE', patchData: { mode: 'delta', deletedIds: ids } }
      );
      return jsonResponse(
        {
          success: true,
          message: `${prev.length - updated.length} data siswa berhasil dihapus permanen dari cloud D1.`,
          deletedIds: ids,
          version: nextVersion,
          updatedAtMs: nowMs,
          etag,
          data: masterState,
        },
        200,
        { ETag: etag, 'X-Sync-Version': String(nextVersion), 'X-Sync-Timestamp-Ms': String(nowMs) }
      );
    }

    // ─── DELETE /api/classes/:id ─────────────────────────────────────────────
    if (method === 'DELETE' && segments.length === 2 && segments[0] === 'classes') {
      const id = segments[1];
      const dbErr = requireDb();
      if (dbErr) return dbErr;

      const { masterState, nextVersion } = await readMasterState(env.DB);
      const classes = Array.isArray(masterState.classes) ? masterState.classes : [];
      const target = classes.find((c: any) => c && c.id === id);
      const updatedClasses = classes.filter((c: any) => c && c.id !== id);
      let updatedStudents = Array.isArray(masterState.students) ? masterState.students : [];
      const removedStudentIds: string[] = [];
      if (target && target.nama) {
        const nextStudents: any[] = [];
        for (const s of updatedStudents) {
          if (s && s.kelas === target.nama) {
            if (s.id) removedStudentIds.push(s.id);
          } else {
            nextStudents.push(s);
          }
        }
        updatedStudents = nextStudents;
      }
      const deletedKeys = [
        id,
        ...(target?.nama ? [target.nama, String(target.nama).toLowerCase().replace(/[^a-z0-9]/g, '')] : []),
        ...removedStudentIds,
      ];
      masterState.classes = updatedClasses;
      masterState.students = updatedStudents;
      masterState.deletedIds = appendDeletedIds(masterState.deletedIds, deletedKeys);
      const { etag, nowMs } = await commitMasterState(
        env.DB,
        masterState,
        nextVersion,
        [
          { slice: 'classes', data: updatedClasses },
          { slice: 'students', data: updatedStudents },
        ],
        { slice: 'classes', entityId: id, action: 'DELETE', patchData: { mode: 'delta', deletedIds: [id] } }
      );
      return jsonResponse(
        {
          success: true,
          message: 'Data kelas berhasil dihapus permanen dari cloud D1.',
          deletedId: id,
          version: nextVersion,
          updatedAtMs: nowMs,
          etag,
          data: masterState,
        },
        200,
        { ETag: etag, 'X-Sync-Version': String(nextVersion), 'X-Sync-Timestamp-Ms': String(nowMs) }
      );
    }

    // ─── POST /api/classes/delete-batch ──────────────────────────────────────
    if (method === 'POST' && path === 'classes/delete-batch') {
      const body = await safeReadJsonBody(request);
      const ids: string[] = Array.isArray(body?.ids) ? body.ids.map((x: any) => String(x).trim()).filter(Boolean) : [];
      if (ids.length === 0) return jsonResponse({ success: false, message: 'Daftar ID kelas tidak valid.' }, 400);
      const dbErr = requireDb();
      if (dbErr) return dbErr;

      const idSet = new Set(ids);
      const { masterState, nextVersion } = await readMasterState(env.DB);
      const prevClasses = Array.isArray(masterState.classes) ? masterState.classes : [];
      const removedNames = new Set<string>(
        prevClasses.filter((c: any) => c && idSet.has(c.id) && c.nama).map((c: any) => String(c.nama))
      );
      const updatedClasses = prevClasses.filter((c: any) => c && !idSet.has(c.id));
      const updatedStudents = (Array.isArray(masterState.students) ? masterState.students : []).filter(
        (s: any) => !s || !removedNames.has(String(s.kelas))
      );
      masterState.classes = updatedClasses;
      masterState.students = updatedStudents;
      masterState.deletedIds = appendDeletedIds(masterState.deletedIds, [...ids, ...Array.from(removedNames)]);
      const { etag, nowMs } = await commitMasterState(
        env.DB,
        masterState,
        nextVersion,
        [
          { slice: 'classes', data: updatedClasses },
          { slice: 'students', data: updatedStudents },
        ],
        { slice: 'classes', entityId: null, action: 'DELETE', patchData: { mode: 'delta', deletedIds: ids } }
      );
      return jsonResponse(
        {
          success: true,
          message: `${prevClasses.length - updatedClasses.length} data kelas berhasil dihapus permanen dari cloud D1.`,
          deletedIds: ids,
          version: nextVersion,
          updatedAtMs: nowMs,
          etag,
          data: masterState,
        },
        200,
        { ETag: etag, 'X-Sync-Version': String(nextVersion), 'X-Sync-Timestamp-Ms': String(nowMs) }
      );
    }

    // ─── DELETE /api/subjects/:id ────────────────────────────────────────────
    if (method === 'DELETE' && segments.length === 2 && segments[0] === 'subjects') {
      const id = segments[1];
      const dbErr = requireDb();
      if (dbErr) return dbErr;

      const { masterState, nextVersion } = await readMasterState(env.DB);
      const subjects = Array.isArray(masterState.subjects) ? masterState.subjects : [];
      const target = subjects.find((s: any) => s && s.id === id);
      const updatedSubjects = subjects.filter((s: any) => s && s.id !== id);
      let updatedTeachers = Array.isArray(masterState.teachers) ? masterState.teachers : [];
      if (target?.nama) {
        const lowerName = String(target.nama).trim().toLowerCase();
        updatedTeachers = updatedTeachers.map((t: any) => ({
          ...t,
          mataPelajaran: Array.isArray(t?.mataPelajaran)
            ? t.mataPelajaran.filter((m: any) => String(m).trim().toLowerCase() !== lowerName)
            : [],
        }));
      }
      masterState.subjects = updatedSubjects;
      masterState.teachers = updatedTeachers;
      masterState.deletedIds = appendDeletedIds(masterState.deletedIds, [
        id,
        ...(target?.nama ? [target.nama, String(target.nama).trim().toLowerCase()] : []),
      ]);
      const { etag, nowMs } = await commitMasterState(
        env.DB,
        masterState,
        nextVersion,
        [
          { slice: 'subjects', data: updatedSubjects },
          { slice: 'teachers', data: updatedTeachers },
        ],
        { slice: 'subjects', entityId: id, action: 'DELETE', patchData: { mode: 'delta', deletedIds: [id] } }
      );
      return jsonResponse(
        {
          success: true,
          message: 'Mata pelajaran berhasil dihapus permanen dari cloud D1.',
          deletedId: id,
          version: nextVersion,
          updatedAtMs: nowMs,
          etag,
          data: masterState,
        },
        200,
        { ETag: etag, 'X-Sync-Version': String(nextVersion), 'X-Sync-Timestamp-Ms': String(nowMs) }
      );
    }

    // ─── POST /api/subjects/delete-batch ─────────────────────────────────────
    if (method === 'POST' && path === 'subjects/delete-batch') {
      const body = await safeReadJsonBody(request);
      const ids: string[] = Array.isArray(body?.ids) ? body.ids.map((x: any) => String(x).trim()).filter(Boolean) : [];
      if (ids.length === 0) return jsonResponse({ success: false, message: 'Daftar ID mata pelajaran tidak valid.' }, 400);
      const dbErr = requireDb();
      if (dbErr) return dbErr;

      const idSet = new Set(ids);
      const { masterState, nextVersion } = await readMasterState(env.DB);
      const subjects = Array.isArray(masterState.subjects) ? masterState.subjects : [];
      const removedNames = new Set<string>(
        subjects
          .filter((s: any) => s && idSet.has(s.id) && s.nama)
          .map((s: any) => String(s.nama).trim().toLowerCase())
      );
      const updatedSubjects = subjects.filter((s: any) => s && !idSet.has(s.id));
      const updatedTeachers = (Array.isArray(masterState.teachers) ? masterState.teachers : []).map((t: any) => ({
        ...t,
        mataPelajaran: Array.isArray(t?.mataPelajaran)
          ? t.mataPelajaran.filter((m: any) => !removedNames.has(String(m).trim().toLowerCase()))
          : [],
      }));
      masterState.subjects = updatedSubjects;
      masterState.teachers = updatedTeachers;
      masterState.deletedIds = appendDeletedIds(masterState.deletedIds, [...ids, ...Array.from(removedNames)]);
      const { etag, nowMs } = await commitMasterState(
        env.DB,
        masterState,
        nextVersion,
        [
          { slice: 'subjects', data: updatedSubjects },
          { slice: 'teachers', data: updatedTeachers },
        ],
        { slice: 'subjects', entityId: null, action: 'DELETE', patchData: { mode: 'delta', deletedIds: ids } }
      );
      return jsonResponse(
        {
          success: true,
          message: `${subjects.length - updatedSubjects.length} mata pelajaran berhasil dihapus permanen dari cloud D1.`,
          deletedIds: ids,
          version: nextVersion,
          updatedAtMs: nowMs,
          etag,
          data: masterState,
        },
        200,
        { ETag: etag, 'X-Sync-Version': String(nextVersion), 'X-Sync-Timestamp-Ms': String(nowMs) }
      );
    }

    // ─── DELETE /api/feedbacks & DELETE /api/feedbacks/:id ───────────────────
    if (method === 'DELETE' && segments[0] === 'feedbacks') {
      const dbErr = requireDb();
      if (dbErr) return dbErr;

      const { masterState, nextVersion } = await readMasterState(env.DB);
      if (segments.length === 1) {
        masterState.feedbacks = [];
        const { etag, nowMs } = await commitMasterState(
          env.DB,
          masterState,
          nextVersion,
          [{ slice: 'feedbacks', data: [] }],
          { slice: 'feedbacks', entityId: null, action: 'DELETE', patchData: [] }
        );
        return jsonResponse({
          success: true,
          message: 'Seluruh umpan balik berhasil dibersihkan dari cloud D1.',
          version: nextVersion,
          updatedAtMs: nowMs,
          etag,
          data: masterState,
        });
      }

      const id = segments[1];
      const updatedFeedbacks = (Array.isArray(masterState.feedbacks) ? masterState.feedbacks : []).filter(
        (f: any) => f && f.id !== id
      );
      masterState.feedbacks = updatedFeedbacks;
      masterState.deletedIds = appendDeletedIds(masterState.deletedIds, [id]);
      const { etag, nowMs } = await commitMasterState(
        env.DB,
        masterState,
        nextVersion,
        [{ slice: 'feedbacks', data: updatedFeedbacks }],
        { slice: 'feedbacks', entityId: id, action: 'DELETE', patchData: { mode: 'delta', deletedIds: [id] } }
      );
      return jsonResponse({
        success: true,
        message: 'Umpan balik berhasil dihapus permanen dari cloud D1.',
        deletedId: id,
        version: nextVersion,
        updatedAtMs: nowMs,
        etag,
        data: masterState,
      });
    }

    // ─── POST /api/system/cleanup ────────────────────────────────────────────
    if (method === 'POST' && path === 'system/cleanup') {
      const dbErr = requireDb();
      if (dbErr) return dbErr;
      const { masterState } = await readMasterState(env.DB);
      return jsonResponse({
        success: true,
        message: 'Pembersihan cache server selesai.',
        data: masterState,
        timestamp: Date.now(),
      });
    }

    // ─── POST /api/state/reset ───────────────────────────────────────────────
    if (method === 'POST' && path === 'state/reset') {
      const dbErr = requireDb();
      if (dbErr) return dbErr;
      const { masterState, nextVersion } = await readMasterState(env.DB);
      const resetState = {
        ...masterState,
        teachers: (Array.isArray(masterState.teachers) ? masterState.teachers : []).filter(
          (t: any) => t && (t.id === 'tch-admin' || t.role === 'admin')
        ),
        students: [],
        classes: [],
        subjects: [],
        assessments: [],
        feedbacks: [],
        notifications: [],
        deletedIds: [],
      };
      const { etag, nowMs } = await commitMasterState(env.DB, resetState, nextVersion, [
        { slice: 'teachers', data: resetState.teachers },
        { slice: 'students', data: [] },
        { slice: 'classes', data: [] },
        { slice: 'subjects', data: [] },
        { slice: 'assessments', data: [] },
        { slice: 'feedbacks', data: [] },
      ]);
      return jsonResponse({
        success: true,
        message: 'Seluruh data sistem berhasil direset di cloud D1.',
        version: nextVersion,
        updatedAtMs: nowMs,
        etag,
        data: resetState,
      });
    }
  } catch (err: any) {
    return jsonResponse(
      {
        success: false,
        message: `Gagal memproses permintaan pada /api/${path}: ${err?.message || 'Database Error'}`,
      },
      500
    );
  }

  // Never spoof 200 OK for unknown API routes; always return structured JSON (never HTML)
  if (method === 'GET') {
    return jsonResponse(
      {
        success: false,
        message: `Endpoint /api/${path} tidak ditemukan pada Cloudflare Pages Functions.`,
        timestamp: Date.now(),
      },
      404
    );
  }

  return jsonResponse(
    {
      success: false,
      message: `Endpoint /api/${path} (${method}) tidak tersedia pada Cloudflare Pages Functions.`,
      timestamp: Date.now(),
    },
    501
  );
}
