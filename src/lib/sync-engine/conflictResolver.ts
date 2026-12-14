/**
 * SiMantri Field-Level Last-Write-Wins (LWW) & Delta Diffing Engine
 *
 * Guarantees:
 * 1. Concurrent edits to DIFFERENT fields of the same record on different devices
 *    never overwrite each other (Field-Level LWW using millisecond timestamps + txId tie-breaker).
 * 2. Slow/congested mobile networks transmit ONLY changed records/fields (Delta Patch)
 *    rather than the entire slice array or master database.
 * 3. Rapid consecutive mutations coalesce cleanly without losing any changed field or entity.
 */

import { DeltaPatchPayload, EntityDeltaPatch, SyncEvent, SyncMetadata } from './types';

let monotonicCounter = 0;

export function generateTxId(deviceId: string = 'dev'): string {
  monotonicCounter = (monotonicCounter + 1) % 10000;
  const now = Date.now();
  const devPart = String(deviceId || 'dev').replace(/[^a-zA-Z0-9]/g, '').slice(-6);
  const rand = Math.random().toString(36).substring(2, 7);
  return `tx_${now}_${monotonicCounter.toString(36)}_${devPart}_${rand}`;
}

export function extractTimestampMs(val: any, fallbackMs = 0): number {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) return val;
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return fallbackMs;
}

function stableEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a === b;
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object') return false;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

function mergeNestedStudentRecordsLWW(
  localRecords: any[],
  remoteRecords: any[],
  remoteFallbackMs: number,
  remoteTxId: string
): any[] {
  const recMap = new Map<string, any>();
  const order: string[] = [];

  for (const r of localRecords || []) {
    if (!r || !r.studentId) continue;
    const id = String(r.studentId);
    recMap.set(id, r);
    order.push(id);
  }

  for (const r of remoteRecords || []) {
    if (!r || !r.studentId) continue;
    const id = String(r.studentId);
    const localRec = recMap.get(id);
    if (!localRec) {
      recMap.set(id, r);
      order.push(id);
      continue;
    }

    const rMs = extractTimestampMs(r.updatedAtMs) || extractTimestampMs(r.updatedAt) || remoteFallbackMs;
    const mergedRec = mergeEntityFieldLevelLWW(localRec, r, rMs, remoteTxId, r._fieldTimestamps);

    // Deep-merge tpScores, tpAchievements, and manualFlags at key level
    if (localRec.tpScores || r.tpScores) {
      const localTp = localRec.tpScores || {};
      const remoteTp = r.tpScores || {};
      const localMs = extractTimestampMs(localRec.updatedAtMs) || 0;
      const mergedTp: Record<string, number | null> = { ...localTp };
      for (const k of Object.keys(remoteTp)) {
        const lTpTs = localRec._fieldTimestamps?.[`tpScores.${k}`] ?? localMs;
        const rTpTs = r._fieldTimestamps?.[`tpScores.${k}`] ?? rMs;
        if (mergedTp[k] === undefined || mergedTp[k] === null) {
          if (remoteTp[k] !== undefined) mergedTp[k] = remoteTp[k];
        } else if (remoteTp[k] !== undefined && (rTpTs > lTpTs || (rTpTs === lTpTs && remoteTxId >= String(localRec._lastTxId || '')))) {
          mergedTp[k] = remoteTp[k];
        }
      }
      mergedRec.tpScores = mergedTp;
    }

    if (localRec.tpAchievements || r.tpAchievements) {
      mergedRec.tpAchievements = { ...(localRec.tpAchievements || {}), ...(r.tpAchievements || {}) };
    }
    if (localRec.manualFlags || r.manualFlags) {
      mergedRec.manualFlags = { ...(localRec.manualFlags || {}), ...(r.manualFlags || {}) };
    }

    recMap.set(id, mergedRec);
  }

  return order.map((id) => recMap.get(id)).filter(Boolean);
}

function mergeNestedSubmissionsLWW(
  localSubs: any[],
  remoteSubs: any[],
  remoteFallbackMs: number,
  remoteTxId: string
): any[] {
  const subMap = new Map<string, any>();
  const order: string[] = [];

  const getSubKey = (s: any) => String(s.studentId || s.id || '');

  for (const s of localSubs || []) {
    if (!s) continue;
    const k = getSubKey(s);
    if (!k) continue;
    subMap.set(k, s);
    order.push(k);
  }

  for (const s of remoteSubs || []) {
    if (!s) continue;
    const k = getSubKey(s);
    if (!k) continue;
    const localSub = subMap.get(k);
    if (!localSub) {
      subMap.set(k, s);
      order.push(k);
      continue;
    }
    const rMs = extractTimestampMs(s.updatedAtMs) || extractTimestampMs(s.waktuKoreksi?.replace?.(' ', 'T')) || remoteFallbackMs;
    subMap.set(k, mergeEntityFieldLevelLWW(localSub, s, rMs, remoteTxId, s._fieldTimestamps));
  }

  return order.map((k) => subMap.get(k)).filter(Boolean);
}

/**
 * Merges two objects/entities field-by-field using per-field millisecond timestamps
 * with deterministic transaction ID tie-breaking.
 * Supports nested record-level merging for `studentRecords` (gradeRecapSheets) and `submissions` (assessments).
 */
export function mergeEntityFieldLevelLWW<T extends Record<string, any>>(
  localItem: T | null | undefined,
  remoteItem: Partial<T> | null | undefined,
  remoteUpdatedAtMs: number,
  remoteTxId: string = '',
  remoteFieldTimestamps?: Record<string, number>
): T {
  if (!localItem || typeof localItem !== 'object') {
    const base = { ...(remoteItem || {}) } as any;
    const fts: Record<string, number> = { ...(remoteFieldTimestamps || {}) };
    Object.keys(base).forEach((k) => {
      if (k !== '_fieldTimestamps' && k !== '_lastTxId' && fts[k] === undefined) {
        fts[k] = remoteUpdatedAtMs;
      }
    });
    base._fieldTimestamps = fts;
    base._lastTxId = remoteTxId || base._lastTxId || '';
    base.updatedAtMs = Math.max(Number(base.updatedAtMs) || 0, remoteUpdatedAtMs);
    return base as T;
  }

  if (!remoteItem || typeof remoteItem !== 'object') {
    return localItem;
  }

  const localFallbackMs =
    extractTimestampMs(localItem.updatedAtMs) ||
    extractTimestampMs(localItem.updatedAt) ||
    extractTimestampMs(localItem.lastActive) ||
    0;
  const localTxId = String(localItem._lastTxId || '');
  const localFieldTs: Record<string, number> = { ...(localItem._fieldTimestamps || {}) };
  const mergedFieldTs: Record<string, number> = { ...localFieldTs };
  const merged: Record<string, any> = { ...localItem };

  const incomingFieldTs = remoteFieldTimestamps || (remoteItem as any)._fieldTimestamps || {};

  for (const key of Object.keys(remoteItem)) {
    if (key === '_fieldTimestamps' || key === '_lastTxId') continue;

    const remoteVal = (remoteItem as any)[key];
    if (remoteVal === undefined) continue;

    const localVal = merged[key];
    const lTs = localFieldTs[key] ?? localFallbackMs;
    const rTs = incomingFieldTs[key] ?? remoteUpdatedAtMs;

    // Nested record-level merge for gradeRecapSheets.studentRecords
    if (key === 'studentRecords' && Array.isArray(localVal) && Array.isArray(remoteVal)) {
      merged[key] = mergeNestedStudentRecordsLWW(localVal, remoteVal, rTs, String(remoteTxId));
      mergedFieldTs[key] = Math.max(lTs, rTs);
      continue;
    }

    // Nested record-level merge for assessments.submissions
    if (key === 'submissions' && Array.isArray(localVal) && Array.isArray(remoteVal)) {
      merged[key] = mergeNestedSubmissionsLWW(localVal, remoteVal, rTs, String(remoteTxId));
      mergedFieldTs[key] = Math.max(lTs, rTs);
      continue;
    }

    if (localVal === undefined) {
      merged[key] = remoteVal;
      mergedFieldTs[key] = rTs;
      continue;
    }

    if (rTs > lTs || (rTs === lTs && String(remoteTxId) >= localTxId)) {
      merged[key] = remoteVal;
      mergedFieldTs[key] = rTs;
    }
  }

  merged._fieldTimestamps = mergedFieldTs;
  merged._lastTxId =
    remoteUpdatedAtMs > localFallbackMs || (remoteUpdatedAtMs === localFallbackMs && String(remoteTxId) > localTxId)
      ? remoteTxId || localTxId
      : localTxId;
  merged.updatedAtMs = Math.max(localFallbackMs, remoteUpdatedAtMs);
  if (remoteItem.updatedAt && (!merged.updatedAt || remoteUpdatedAtMs >= localFallbackMs)) {
    merged.updatedAt = remoteItem.updatedAt;
  }

  return merged as T;
}

/**
 * Computes a minimal delta patch between previous slice state and next slice state.
 * For large slices where only 1-20 records changed, shrinks payload by up to 98%.
 */
export function computeDeltaPatch(
  prevSliceData: any,
  nextSliceData: any,
  nowMs: number,
  txId: string
): DeltaPatchPayload {
  // 1. Object / Singleton slice (e.g., schoolInfo, examManagement, litnumScheduleConfig)
  if (
    nextSliceData &&
    typeof nextSliceData === 'object' &&
    !Array.isArray(nextSliceData)
  ) {
    if (!prevSliceData || typeof prevSliceData !== 'object' || Array.isArray(prevSliceData)) {
      return { mode: 'full', changedFields: nextSliceData };
    }

    const changedFields: Record<string, any> = {};
    let changeCount = 0;

    for (const key of Object.keys(nextSliceData)) {
      if (key === '_fieldTimestamps' || key === '_lastTxId') continue;
      if (!stableEqual(prevSliceData[key], nextSliceData[key])) {
        changedFields[key] = nextSliceData[key];
        changeCount++;
      }
    }

    if (changeCount === 0) {
      return { mode: 'delta', changedFields: {} };
    }

    return {
      mode: 'delta',
      changedFields,
    };
  }

  // 2. Array slice (e.g., teachers, students, assessments, classes, subjects, dailyAttendances)
  if (Array.isArray(nextSliceData)) {
    if (!Array.isArray(prevSliceData) || prevSliceData.length === 0) {
      return { mode: 'full', upserts: nextSliceData };
    }

    const prevMap = new Map<string, any>();
    for (const item of prevSliceData) {
      if (item && item.id !== undefined && item.id !== null) {
        prevMap.set(String(item.id), item);
      }
    }

    const nextIds = new Set<string>();
    const upserts: any[] = [];
    const entityPatches: EntityDeltaPatch[] = [];

    for (const item of nextSliceData) {
      if (!item || item.id === undefined || item.id === null) {
        // Items without ID cannot be reliably diffed -> fallback to full array
        return { mode: 'full', upserts: nextSliceData };
      }
      const id = String(item.id);
      nextIds.add(id);
      const prev = prevMap.get(id);

      if (!prev) {
        upserts.push({
          ...item,
          updatedAtMs: item.updatedAtMs || nowMs,
          _lastTxId: txId,
        });
      } else if (!stableEqual(prev, item)) {
        const changedFields: Record<string, any> = {};
        const fieldTimestamps: Record<string, number> = {};
        let hasChanges = false;

        const allKeys = new Set([...Object.keys(prev), ...Object.keys(item)]);
        for (const k of allKeys) {
          if (k === '_fieldTimestamps' || k === '_lastTxId') continue;
          if (!stableEqual(prev[k], item[k])) {
            changedFields[k] = item[k];
            fieldTimestamps[k] = nowMs;
            hasChanges = true;
          }
        }

        if (hasChanges) {
          entityPatches.push({
            id,
            changedFields,
            fieldTimestamps,
            updatedAtMs: nowMs,
          });
        }
      }
    }

    const deletedIds: string[] = [];
    prevMap.forEach((_, id) => {
      if (!nextIds.has(id)) {
        deletedIds.push(id);
      }
    });

    const totalTouched = upserts.length + entityPatches.length + deletedIds.length;
    const totalBaseline = Math.max(prevSliceData.length, nextSliceData.length, 1);

    // If bulk import (> 65% of dataset changed and > 50 records), send full snapshot
    if (totalTouched > 50 && totalTouched / totalBaseline > 0.65) {
      return { mode: 'full', upserts: nextSliceData, deletedIds };
    }

    return {
      mode: 'delta',
      upserts: upserts.length > 0 ? upserts : undefined,
      entityPatches: entityPatches.length > 0 ? entityPatches : undefined,
      deletedIds: deletedIds.length > 0 ? deletedIds : undefined,
    };
  }

  return { mode: 'full' };
}

/**
 * Applies an incoming delta or full slice payload onto the current slice using Field-Level LWW.
 */
export function applyDeltaToSlice(
  currentSliceData: any,
  delta: DeltaPatchPayload | undefined,
  fallbackData: any,
  metadata: SyncMetadata
): any {
  const remoteUpdatedAtMs =
    extractTimestampMs(metadata.updatedAtMs) ||
    extractTimestampMs(metadata.updatedAt) ||
    metadata.timestamp ||
    Date.now();
  const remoteTxId = metadata.txId || metadata.id || '';

  // 1. Delta mode handling
  if (delta && delta.mode === 'delta') {
    // Object / singleton slice delta
    if (delta.changedFields && typeof delta.changedFields === 'object' && !Array.isArray(currentSliceData)) {
      return mergeEntityFieldLevelLWW(
        currentSliceData && typeof currentSliceData === 'object' ? currentSliceData : {},
        delta.changedFields,
        remoteUpdatedAtMs,
        remoteTxId,
        metadata.fieldTimestamps
      );
    }

    // Array slice delta
    const baseArr = Array.isArray(currentSliceData) ? [...currentSliceData] : [];
    const itemMap = new Map<string, any>();
    const order: string[] = [];

    for (const item of baseArr) {
      if (item && item.id !== undefined) {
        const id = String(item.id);
        itemMap.set(id, item);
        order.push(id);
      }
    }

    // Apply deletes
    if (Array.isArray(delta.deletedIds)) {
      for (const delId of delta.deletedIds) {
        itemMap.delete(String(delId));
      }
    }

    // Apply upserts (new or full items)
    if (Array.isArray(delta.upserts)) {
      for (const upItem of delta.upserts) {
        if (!upItem || upItem.id === undefined) continue;
        const id = String(upItem.id);
        const existing = itemMap.get(id);
        const merged = mergeEntityFieldLevelLWW(
          existing,
          upItem,
          extractTimestampMs(upItem.updatedAtMs, remoteUpdatedAtMs),
          remoteTxId,
          upItem._fieldTimestamps
        );
        if (!existing) order.push(id);
        itemMap.set(id, merged);
      }
    }

    // Apply field-level entity patches
    if (Array.isArray(delta.entityPatches)) {
      for (const patch of delta.entityPatches) {
        if (!patch || !patch.id) continue;
        const id = String(patch.id);
        const existing = itemMap.get(id);
        const merged = mergeEntityFieldLevelLWW(
          existing,
          { id, ...patch.changedFields },
          patch.updatedAtMs || remoteUpdatedAtMs,
          remoteTxId,
          patch.fieldTimestamps
        );
        if (!existing) order.push(id);
        itemMap.set(id, merged);
      }
    }

    const result: any[] = [];
    const emitted = new Set<string>();
    for (const id of order) {
      if (itemMap.has(id) && !emitted.has(id)) {
        result.push(itemMap.get(id));
        emitted.add(id);
      }
    }
    return result;
  }

  // 2. Full-slice fallback with Field-Level LWW merge (additive/non-destructive for offline items)
  if (Array.isArray(fallbackData)) {
    if (!Array.isArray(currentSliceData) || currentSliceData.length === 0) {
      return fallbackData;
    }

    const localMap = new Map<string, any>();
    for (const item of currentSliceData) {
      if (item && item.id !== undefined) {
        localMap.set(String(item.id), item);
      }
    }

    const seenIds = new Set<string>();
    const mergedList = fallbackData.map((remoteItem: any) => {
      if (!remoteItem || remoteItem.id === undefined) return remoteItem;
      const idStr = String(remoteItem.id);
      seenIds.add(idStr);
      const localItem = localMap.get(idStr);
      if (!localItem) return remoteItem;
      return mergeEntityFieldLevelLWW(
        localItem,
        remoteItem,
        extractTimestampMs(remoteItem.updatedAtMs, remoteUpdatedAtMs),
        remoteTxId,
        remoteItem._fieldTimestamps
      );
    });

    // Preserve locally created items that are newer or not yet on server (never drop offline creations)
    for (const [idStr, localItem] of localMap.entries()) {
      if (!seenIds.has(idStr) && !localItem?.isDeleted) {
        const localMs = extractTimestampMs(localItem?.updatedAtMs) || extractTimestampMs(localItem?.updatedAt) || 0;
        if (localMs >= remoteUpdatedAtMs || delta?.mode !== 'full') {
          mergedList.push(localItem);
        }
      }
    }

    return mergedList;
  }

  if (fallbackData && typeof fallbackData === 'object') {
    return mergeEntityFieldLevelLWW(
      currentSliceData && typeof currentSliceData === 'object' ? currentSliceData : {},
      fallbackData,
      remoteUpdatedAtMs,
      remoteTxId,
      metadata.fieldTimestamps
    );
  }

  return fallbackData !== undefined ? fallbackData : currentSliceData;
}

/**
 * Coalesces two pending SyncEvents targeting the same slice without dropping
 * intermediate field updates or item mutations during slow-network batching.
 */
export function coalesceSyncEvents(prev: SyncEvent, next: SyncEvent): SyncEvent {
  if (prev.payload.slice !== next.payload.slice) {
    return next;
  }

  const prevDelta = prev.payload.delta;
  const nextDelta = next.payload.delta;

  if (prevDelta?.mode === 'delta' && nextDelta?.mode === 'delta') {
    // Merge object field patches
    if (prevDelta.changedFields || nextDelta.changedFields) {
      return {
        ...next,
        metadata: {
          ...next.metadata,
          fieldTimestamps: {
            ...(prev.metadata.fieldTimestamps || {}),
            ...(next.metadata.fieldTimestamps || {}),
          },
        },
        payload: {
          ...next.payload,
          delta: {
            mode: 'delta',
            changedFields: {
              ...(prevDelta.changedFields || {}),
              ...(nextDelta.changedFields || {}),
            },
          },
        },
      };
    }

    // Merge array upserts, entityPatches, and deletedIds
    const deletedSet = new Set<string>([
      ...(prevDelta.deletedIds || []),
      ...(nextDelta.deletedIds || []),
    ]);

    const upsertMap = new Map<string, any>();
    (prevDelta.upserts || []).forEach((u: any) => {
      if (u?.id !== undefined && !deletedSet.has(String(u.id))) {
        upsertMap.set(String(u.id), u);
      }
    });
    (nextDelta.upserts || []).forEach((u: any) => {
      if (u?.id !== undefined) {
        deletedSet.delete(String(u.id));
        const existing = upsertMap.get(String(u.id));
        upsertMap.set(
          String(u.id),
          existing
            ? mergeEntityFieldLevelLWW(existing, u, next.metadata.updatedAtMs || next.metadata.timestamp, next.metadata.txId)
            : u
        );
      }
    });

    const patchMap = new Map<string, EntityDeltaPatch>();
    (prevDelta.entityPatches || []).forEach((p) => {
      if (!deletedSet.has(String(p.id))) {
        patchMap.set(String(p.id), p);
      }
    });
    (nextDelta.entityPatches || []).forEach((p) => {
      deletedSet.delete(String(p.id));
      const id = String(p.id);
      if (upsertMap.has(id)) {
        upsertMap.set(
          id,
          mergeEntityFieldLevelLWW(
            upsertMap.get(id),
            p.changedFields,
            p.updatedAtMs,
            next.metadata.txId,
            p.fieldTimestamps
          )
        );
      } else {
        const existing = patchMap.get(id);
        patchMap.set(
          id,
          existing
            ? {
                id,
                changedFields: { ...existing.changedFields, ...p.changedFields },
                fieldTimestamps: { ...existing.fieldTimestamps, ...p.fieldTimestamps },
                updatedAtMs: Math.max(existing.updatedAtMs, p.updatedAtMs),
              }
            : p
        );
      }
    });

    return {
      ...next,
      payload: {
        ...next.payload,
        delta: {
          mode: 'delta',
          upserts: upsertMap.size > 0 ? Array.from(upsertMap.values()) : undefined,
          entityPatches: patchMap.size > 0 ? Array.from(patchMap.values()) : undefined,
          deletedIds: deletedSet.size > 0 ? Array.from(deletedSet) : undefined,
        },
      },
    };
  }

  return next;
}
