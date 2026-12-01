// Cloudflare Pages Function: /api/teachers/presence (POST)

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
    const body: any = await request.json();
    const {
      teacherId,
      status,
      activeModule,
      currentView,
      currentActivity,
      activeAssessmentId,
      activeAssessmentInfo,
      lastHeartbeatAt,
      lastActive,
      manualOverride,
    } = body || {};

    const nowMs = typeof lastHeartbeatAt === 'number' && lastHeartbeatAt > 0 ? lastHeartbeatAt : Date.now();
    const nowIso = lastActive || new Date(nowMs).toISOString();

    if (env.DB && teacherId) {
      try {
        const row = await env.DB.prepare('SELECT data FROM simantri_state WHERE id = ?').bind('master').first();
        if (row && row.data) {
          const master = JSON.parse(row.data);
          if (Array.isArray(master.teachers)) {
            let meaningfulChange = false;
            master.teachers = master.teachers.map((t: any) => {
              if (t.id === teacherId) {
                if (status === 'offline') {
                  if (t.status !== 'offline') meaningfulChange = true;
                  return {
                    ...t,
                    status: 'offline',
                    lastActive: nowIso,
                    lastHeartbeatAt: nowMs,
                    manualOverride: false,
                    activeModule: undefined,
                    currentView: undefined,
                    currentActivity: undefined,
                  };
                }
                const nextStatus = status || t.status || 'online';
                if (
                  t.status !== nextStatus ||
                  (activeModule && t.activeModule !== activeModule) ||
                  (currentView && t.currentView !== currentView) ||
                  (currentActivity && t.currentActivity !== currentActivity)
                ) {
                  meaningfulChange = true;
                }
                return {
                  ...t,
                  status: nextStatus,
                  hasLoggedIn: true,
                  lastLogin: t.lastLogin || nowIso,
                  lastActive: nowIso,
                  lastHeartbeatAt: nowMs,
                  manualOverride: Boolean(manualOverride),
                  ...(activeModule ? { activeModule } : {}),
                  ...(currentView ? { currentView } : {}),
                  ...(currentActivity ? { currentActivity } : {}),
                  ...(activeAssessmentId !== undefined ? { activeAssessmentId } : {}),
                  ...(activeAssessmentInfo !== undefined ? { activeAssessmentInfo } : {}),
                };
              }
              return t;
            });

            const currentVer = Number(master.version) || 1;
            const nextVer = meaningfulChange ? currentVer + 1 : currentVer;
            if (meaningfulChange) {
              master.version = nextVer;
              master.lastUpdated = nowIso;
            }

            await env.DB.prepare(`
              INSERT INTO simantri_state (id, data, version, updated_at)
              VALUES ('master', ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                data = excluded.data,
                version = excluded.version,
                updated_at = excluded.updated_at
            `).bind(JSON.stringify(master), nextVer, meaningfulChange ? nowIso : (master.lastUpdated || nowIso)).run();

            if (meaningfulChange) {
              await env.DB.prepare(`
                INSERT INTO app_state_meta (key, version, last_updated)
                VALUES ('master', ?, ?)
                ON CONFLICT(key) DO UPDATE SET
                  version = excluded.version,
                  last_updated = excluded.last_updated
              `).bind(nextVer, nowIso).run().catch(() => {});
            }
          }
        }
      } catch (e) {
        console.warn('[D1 Presence Error]:', e);
      }
    }

    return new Response(JSON.stringify({ success: true, teacherId, status, lastHeartbeatAt: nowMs, timestamp: nowIso }), {
      status: 200,
      headers: JSON_HEADERS,
    });
  } catch (err: any) {
    return new Response(
      JSON.stringify({ success: false, error: err?.message || 'Presence error' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
}
