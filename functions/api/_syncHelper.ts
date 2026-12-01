// Shared Cloudflare Pages Functions Helper for Real-Time Delta Sync, ETag 304, & Field-Level LWW
// Note: Underscore prefix prevents Cloudflare Pages from exposing this file as a public route.

export interface D1Env {
  DB?: any;
}

export const NO_STORE_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'ETag, X-Sync-Version, X-Sync-Timestamp-Ms',
};

let isolateSchemaInitialized = false;

export async function ensureRealtimeSchema(db: any): Promise<void> {
  if (!db || isolateSchemaInitialized) return;
  try {
    await db.batch([
      db.prepare(`
        CREATE TABLE IF NOT EXISTS app_state_meta (
          key TEXT PRIMARY KEY,
          version INTEGER NOT NULL DEFAULT 1,
          last_updated TEXT NOT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `),
      db.prepare(`
        CREATE TABLE IF NOT EXISTS simantri_state (
          id TEXT PRIMARY KEY,
          data TEXT NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL
        )
      `),
      db.prepare(`
        CREATE TABLE IF NOT EXISTS sync_delta_log (
          tx_id TEXT PRIMARY KEY,
          slice TEXT NOT NULL,
          entity_id TEXT,
          action TEXT NOT NULL,
          patch_data TEXT NOT NULL,
          field_timestamps TEXT,
          device_id TEXT,
          tab_id TEXT,
          version INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL,
          updated_at TEXT NOT NULL
        )
      `),
      db.prepare(`CREATE INDEX IF NOT EXISTS idx_sync_delta_log_ms_ver ON sync_delta_log (updated_at_ms, version)`),
      db.prepare(`CREATE INDEX IF NOT EXISTS idx_sync_delta_log_slice_ms ON sync_delta_log (slice, updated_at_ms)`),
      db.prepare(`CREATE INDEX IF NOT EXISTS idx_simantri_state_updated_at ON simantri_state (updated_at)`),
    ]);
    isolateSchemaInitialized = true;
  } catch (err) {
    // Allow retry next request if transient
  }
}

export function toEpochMs(isoOrMs: any, fallback = Date.now()): number {
  if (typeof isoOrMs === 'number' && Number.isFinite(isoOrMs) && isoOrMs > 0) return isoOrMs;
  if (typeof isoOrMs === 'string' && isoOrMs.trim()) {
    const parsed = Date.parse(isoOrMs);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return fallback;
}

export function buildEtag(version: number, updatedAtMs: number): string {
  return `W/"v${version}-${updatedAtMs}"`;
}

export function isIfNoneMatchHit(request: Request, etag: string): boolean {
  const header = request.headers.get('If-None-Match');
  if (!header) return false;
  const trimmed = header.trim();
  if (trimmed === '*') return true;
  return trimmed
    .split(',')
    .map((s) => s.trim())
    .some((candidate) => candidate === etag || candidate === etag.replace(/^W\//, ''));
}

export function createNotModifiedResponse(etag: string, version: number, updatedAtMs: number): Response {
  return new Response(null, {
    status: 304,
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'ETag, X-Sync-Version, X-Sync-Timestamp-Ms',
      'ETag': etag,
      'X-Sync-Version': String(version),
      'X-Sync-Timestamp-Ms': String(updatedAtMs),
    },
  });
}

export function mergeObjectFieldLevelLWW(
  localObj: Record<string, any> | undefined,
  remoteObj: Record<string, any> | undefined,
  remoteUpdatedAtMs: number,
  remoteTxId: string,
  remoteFieldTimestamps?: Record<string, number>
): Record<string, any> {
  const local = localObj && typeof localObj === 'object' ? { ...localObj } : {};
  const remote = remoteObj && typeof remoteObj === 'object' ? remoteObj : {};

  const localFallbackMs =
    toEpochMs(local.updatedAtMs, 0) ||
    toEpochMs(local.updatedAt, 0) ||
    toEpochMs(local.lastActive, 0) ||
    0;
  const localTxId = String(local._lastTxId || '');
  const localFieldTs: Record<string, number> = { ...(local._fieldTimestamps || {}) };
  const mergedFieldTs: Record<string, number> = { ...localFieldTs };
  const incomingFieldTs = remoteFieldTimestamps || remote._fieldTimestamps || {};

  for (const key of Object.keys(remote)) {
    if (key === '_fieldTimestamps' || key === '_lastTxId') continue;
    const remoteVal = remote[key];
    if (remoteVal === undefined) continue;

    if (local[key] === undefined) {
      local[key] = remoteVal;
      mergedFieldTs[key] = incomingFieldTs[key] ?? remoteUpdatedAtMs;
      continue;
    }

    const lTs = localFieldTs[key] ?? localFallbackMs;
    const rTs = incomingFieldTs[key] ?? remoteUpdatedAtMs;

    if (rTs > lTs || (rTs === lTs && String(remoteTxId) >= localTxId)) {
      local[key] = remoteVal;
      mergedFieldTs[key] = rTs;
    }
  }

  local._fieldTimestamps = mergedFieldTs;
  local._lastTxId =
    remoteUpdatedAtMs > localFallbackMs || (remoteUpdatedAtMs === localFallbackMs && String(remoteTxId) > localTxId)
      ? remoteTxId || localTxId
      : localTxId;
  local.updatedAtMs = Math.max(localFallbackMs, remoteUpdatedAtMs);
  if (remote.updatedAt && (!local.updatedAt || remoteUpdatedAtMs >= localFallbackMs)) {
    local.updatedAt = remote.updatedAt;
  }

  return local;
}

export function applyServerSliceMutationWithLWW(
  masterState: Record<string, any>,
  slice: string,
  data: any,
  delta: any,
  updatedAtMs: number,
  txId: string,
  fieldTimestamps?: Record<string, number>
): void {
  // Handle delta-structured patch first
  if (delta && delta.mode === 'delta') {
    const current = masterState[slice];
    if (delta.changedFields && typeof delta.changedFields === 'object' && !Array.isArray(current)) {
      masterState[slice] = mergeObjectFieldLevelLWW(
        current,
        delta.changedFields,
        updatedAtMs,
        txId,
        fieldTimestamps
      );
      return;
    }

    const baseArr = Array.isArray(current) ? [...current] : [];
    const map = new Map<string, any>();
    const order: string[] = [];

    for (const row of baseArr) {
      if (row && row.id !== undefined) {
        const id = String(row.id);
        map.set(id, row);
        order.push(id);
      }
    }

    if (Array.isArray(delta.deletedIds)) {
      for (const delId of delta.deletedIds) {
        map.delete(String(delId));
      }
    }

    if (Array.isArray(delta.upserts)) {
      for (const up of delta.upserts) {
        if (!up || up.id === undefined) continue;
        const id = String(up.id);
        const existing = map.get(id);
        const merged = mergeObjectFieldLevelLWW(
          existing,
          up,
          toEpochMs(up.updatedAtMs, updatedAtMs),
          txId,
          up._fieldTimestamps
        );
        if (!existing) order.push(id);
        map.set(id, merged);
      }
    }

    if (Array.isArray(delta.entityPatches)) {
      for (const p of delta.entityPatches) {
        if (!p || !p.id) continue;
        const id = String(p.id);
        const existing = map.get(id);
        const merged = mergeObjectFieldLevelLWW(
          existing,
          { id, ...p.changedFields },
          p.updatedAtMs || updatedAtMs,
          txId,
          p.fieldTimestamps
        );
        if (!existing) order.push(id);
        map.set(id, merged);
      }
    }

    const result: any[] = [];
    const emitted = new Set<string>();
    for (const id of order) {
      if (map.has(id) && !emitted.has(id)) {
        result.push(map.get(id));
        emitted.add(id);
      }
    }
    masterState[slice] = result;
    return;
  }

  // Handle standard slice payload
  if (slice === 'schoolInfo') {
    masterState.schoolInfo = mergeObjectFieldLevelLWW(
      masterState.schoolInfo,
      data?.schoolInfo || data,
      updatedAtMs,
      txId,
      fieldTimestamps
    );
  } else if (slice === 'examManagement') {
    masterState.examManagement = mergeObjectFieldLevelLWW(
      masterState.examManagement,
      data?.examManagement || data,
      updatedAtMs,
      txId,
      fieldTimestamps
    );
  } else if (slice === 'meta' && data && typeof data === 'object') {
    if (data.schoolInfo) {
      masterState.schoolInfo = mergeObjectFieldLevelLWW(masterState.schoolInfo, data.schoolInfo, updatedAtMs, txId);
    }
    if (data.examManagement) {
      masterState.examManagement = mergeObjectFieldLevelLWW(masterState.examManagement, data.examManagement, updatedAtMs, txId);
    }
    if (data.litnumScheduleConfig) {
      masterState.litnumScheduleConfig = data.litnumScheduleConfig;
    }
    if (Array.isArray(data.deletedIds)) {
      masterState.deletedIds = data.deletedIds;
    }
  } else if (Array.isArray(data)) {
    const existingArr = Array.isArray(masterState[slice]) ? masterState[slice] : [];
    const existingMap = new Map<string, any>();
    for (const row of existingArr) {
      if (row && row.id !== undefined) existingMap.set(String(row.id), row);
    }
    masterState[slice] = data.map((row: any) => {
      if (!row || row.id === undefined) return row;
      const prev = existingMap.get(String(row.id));
      if (!prev) return row;
      return mergeObjectFieldLevelLWW(
        prev,
        row,
        toEpochMs(row.updatedAtMs, updatedAtMs),
        txId,
        row._fieldTimestamps
      );
    });
  } else if (data && typeof data === 'object') {
    masterState[slice] = mergeObjectFieldLevelLWW(
      masterState[slice],
      data,
      updatedAtMs,
      txId,
      fieldTimestamps
    );
  } else {
    masterState[slice] = data;
  }
}
