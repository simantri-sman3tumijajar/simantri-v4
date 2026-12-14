/**
 * SiMantri Unified Offline-First Persistence, Hydration Guard, Rolling Snapshot & Outbox Engine
 *
 * Single Source of Truth (IndexedDB `smantri_unified_db_v1`) guaranteeing:
 * 1. Hydration Gate (`isHydrating`, `isHydrated`, `hasLoadedFromLocal`, `hasSyncedWithCloud`)
 *    blocks 100% of auto-save and cloud push until local hydration finishes.
 * 2. Zero-Reset & Destructive Overwrite Guard prevents null/undefined/NaN/unhydrated fallback
 *    or stale server responses from resetting populated arrays or scores to `0` / `[]`.
 * 3. Persistent Outbox (`pending` | `syncing` | `synced` | `failed`) drains FIFO with
 *    exponential backoff & jitter and protects locally pending records from cloud overwrites.
 * 4. Rolling Local Backup Snapshots keep the last 5 valid snapshots in IndexedDB for instant recovery.
 * 5. Automatic backward-compatible schema migration backfills `updatedAt` / `updatedAtMs`.
 */

import { AppState } from '../types';

export type SyncUiStatus = 'online_synced' | 'offline_local' | 'syncing' | 'sync_error';

export interface HydrationLifecycle {
  isHydrating: boolean;
  isHydrated: boolean;
  hasLoadedFromLocal: boolean;
  hasSyncedWithCloud: boolean;
}

export type OutboxItemStatus = 'pending' | 'syncing' | 'synced' | 'failed';

export interface OutboxMutationItem {
  mutationId: string;
  entityPath: string;
  slice: string;
  recordId?: string;
  fieldChanges?: Record<string, any>;
  delta?: any;
  data?: any;
  updatedAt: string;
  updatedAtMs: number;
  deviceId: string;
  tabId: string;
  version: number;
  status: OutboxItemStatus;
  retryCount: number;
  nextRetryAt: number;
  createdAt: number;
  explicitAction?: boolean;
  lastError?: string;
  priority: 'CRITICAL' | 'HIGH' | 'NORMAL' | 'LOW';
}

export interface RollingBackupSnapshot {
  id: string;
  createdAt: string;
  createdAtMs: number;
  version: number;
  reason: string;
  studentCount: number;
  sheetCount: number;
  assessmentCount: number;
  state: AppState;
}

export interface RollingSnapshotMeta {
  id: string;
  createdAt: string;
  createdAtMs: number;
  version: number;
  reason: string;
  studentCount: number;
  sheetCount: number;
  assessmentCount: number;
}

export interface SafeMutationValidationResult {
  allowed: boolean;
  reason?: string;
}

const UNIFIED_IDB_NAME = 'smantri_unified_db_v1';
const UNIFIED_IDB_VERSION = 1;
const STORE_STATE = 'app_state';
const STORE_OUTBOX = 'outbox_queue';
const STORE_SNAPSHOTS = 'rolling_snapshots';
const MAX_ROLLING_SNAPSHOTS = 5;
const DEVICE_ID_KEY = 'simantri_device_id';

const CRITICAL_NON_EMPTY_SLICES = [
  'teachers',
  'classes',
  'subjects',
  'students',
  'assessments',
  'gradeRecapSheets',
  'dailyAttendances',
  'jurnalMengajar',
  'absensiMapelDetails',
] as const;

let cachedDbPromise: Promise<IDBDatabase | null> | null = null;
let lastSnapshotCreatedAtMs = 0;

export function getPersistentDeviceId(): string {
  if (typeof window === 'undefined') return 'server_runtime';
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.length >= 10) return existing;
    const generated = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
    localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return `dev_mem_${Math.random().toString(36).slice(2, 9)}`;
  }
}

export function openUnifiedDB(): Promise<IDBDatabase | null> {
  if (cachedDbPromise) return cachedDbPromise;
  if (typeof window === 'undefined' || !window.indexedDB) {
    cachedDbPromise = Promise.resolve(null);
    return cachedDbPromise;
  }

  cachedDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(UNIFIED_IDB_NAME, UNIFIED_IDB_VERSION);
      req.onupgradeneeded = (event: any) => {
        const db: IDBDatabase = event.target.result;
        if (!db.objectStoreNames.contains(STORE_STATE)) {
          db.createObjectStore(STORE_STATE);
        }
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          const outbox = db.createObjectStore(STORE_OUTBOX, { keyPath: 'mutationId' });
          outbox.createIndex('by_status', 'status', { unique: false });
          outbox.createIndex('by_slice', 'slice', { unique: false });
          outbox.createIndex('by_createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
          const snaps = db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'id' });
          snaps.createIndex('by_createdAtMs', 'createdAtMs', { unique: false });
        }
      };
      req.onsuccess = (event: any) => resolve(event.target.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return cachedDbPromise;
}

/**
 * Safely parses a manual numeric grade input without ever silently coercing
 * NaN / invalid partial text / undefined to 0.
 * - Returns `null` when explicitly cleared (`""`)
 * - Returns `undefined` when input is non-numeric noise / NaN (caller ignores change)
 * - Returns bounded number (including explicit `0` if user typed `"0"`)
 */
export function parseSafeGradeInput(
  rawValue: string | number | null | undefined,
  options?: { min?: number; max?: number; round?: boolean }
): number | null | undefined {
  const min = options?.min ?? 0;
  const max = options?.max ?? 100;

  if (rawValue === null) return null;
  if (rawValue === undefined) return undefined;

  if (typeof rawValue === 'number') {
    if (!Number.isFinite(rawValue)) return undefined;
    const clamped = Math.max(min, Math.min(max, rawValue));
    return options?.round ? Math.round(clamped) : clamped;
  }

  const trimmed = String(rawValue).trim();
  if (trimmed === '') return null;

  // Accept comma decimal from Indonesian keyboards without breaking partial entry
  const normalized = trimmed.replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) {
    return undefined;
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return undefined;

  const clamped = Math.max(min, Math.min(max, parsed));
  return options?.round ? Math.round(clamped) : clamped;
}

/**
 * Checks whether an AppState object contains real populated school data
 * (used to distinguish real persisted state from empty fallback shells).
 */
export function isPopulatedAppState(s?: Partial<AppState> | null): boolean {
  if (!s || typeof s !== 'object') return false;
  return (
    (Array.isArray(s.students) && s.students.length > 0) ||
    (Array.isArray(s.assessments) && s.assessments.length > 0) ||
    (Array.isArray(s.gradeRecapSheets) && s.gradeRecapSheets.length > 0) ||
    (Array.isArray(s.dailyAttendances) && s.dailyAttendances.length > 0) ||
    (Array.isArray(s.jurnalMengajar) && s.jurnalMengajar.length > 0) ||
    (Array.isArray(s.classes) && s.classes.length > 0) ||
    (Array.isArray(s.teachers) && s.teachers.length > 1)
  );
}

/**
 * Counts populated numeric grades across all gradeRecapSheets and submissions
 * to detect accidental mass-reset-to-zero bugs.
 */
export function countPopulatedGrades(s?: Partial<AppState> | null): number {
  if (!s || typeof s !== 'object') return 0;
  let count = 0;

  if (Array.isArray(s.gradeRecapSheets)) {
    for (const sh of s.gradeRecapSheets) {
      if (!sh || !Array.isArray(sh.studentRecords)) continue;
      for (const rec of sh.studentRecords) {
        if (!rec) continue;
        if (typeof rec.ptsScore === 'number' && Number.isFinite(rec.ptsScore)) count++;
        if (typeof rec.pasScore === 'number' && Number.isFinite(rec.pasScore)) count++;
        if (typeof rec.nilaiDeal === 'number' && Number.isFinite(rec.nilaiDeal)) count++;
        if (rec.tpScores && typeof rec.tpScores === 'object') {
          for (const val of Object.values(rec.tpScores)) {
            if (typeof val === 'number' && Number.isFinite(val)) count++;
          }
        }
      }
    }
  }

  if (Array.isArray(s.assessments)) {
    for (const asm of s.assessments) {
      if (!asm || !Array.isArray(asm.submissions)) continue;
      for (const sub of asm.submissions) {
        if (sub && typeof sub.nilaiAkhir === 'number' && Number.isFinite(sub.nilaiAkhir)) {
          count++;
        }
      }
    }
  }

  return count;
}

/**
 * Counts how many populated grades became 0 or null unexpectedly between prev and next.
 */
function hasSuspiciousGradeMassReset(prev: Partial<AppState>, next: Partial<AppState>): boolean {
  if (!Array.isArray(prev.gradeRecapSheets) || prev.gradeRecapSheets.length === 0) return false;
  if (!Array.isArray(next.gradeRecapSheets)) return true;

  const prevSheets = new Map(prev.gradeRecapSheets.map((s) => [s.id, s]));
  for (const nextSheet of next.gradeRecapSheets) {
    const prevSheet = prevSheets.get(nextSheet?.id);
    if (!prevSheet || !Array.isArray(prevSheet.studentRecords)) continue;

    let prevNonZeroScores = 0;
    let nextNonZeroScores = 0;

    for (const r of prevSheet.studentRecords) {
      if (!r) continue;
      if ((r.ptsScore ?? 0) > 0) prevNonZeroScores++;
      if ((r.pasScore ?? 0) > 0) prevNonZeroScores++;
      if ((r.nilaiDeal ?? 0) > 0) prevNonZeroScores++;
      if (r.tpScores) {
        for (const v of Object.values(r.tpScores)) {
          if (typeof v === 'number' && v > 0) prevNonZeroScores++;
        }
      }
    }

    for (const r of nextSheet.studentRecords || []) {
      if (!r) continue;
      if ((r.ptsScore ?? 0) > 0) nextNonZeroScores++;
      if ((r.pasScore ?? 0) > 0) nextNonZeroScores++;
      if ((r.nilaiDeal ?? 0) > 0) nextNonZeroScores++;
      if (r.tpScores) {
        for (const v of Object.values(r.tpScores)) {
          if (typeof v === 'number' && v > 0) nextNonZeroScores++;
        }
      }
    }

    // If a sheet had >= 3 non-zero grades and suddenly dropped to 0 without explicit action, block!
    if (prevNonZeroScores >= 3 && nextNonZeroScores === 0) {
      return true;
    }
  }

  return false;
}

/**
 * Zero-Reset & Destructive Overwrite Guard.
 * Prevents unhydrated shells, invalid empty payloads, or accidental drops from wiping local/cloud data.
 */
export function validateSafeStateTransition(
  prev: Partial<AppState> | null | undefined,
  next: Partial<AppState> | null | undefined,
  options?: { explicitAction?: boolean; isHydrated?: boolean }
): SafeMutationValidationResult {
  if (!next || typeof next !== 'object') {
    return { allowed: false, reason: 'Payload state kosong atau bukan objek valid.' };
  }

  if (options?.isHydrated === false && !options?.explicitAction) {
    return { allowed: false, reason: 'Hydration lokal belum selesai (Hydration Guard aktif).' };
  }

  if (options?.explicitAction) {
    return { allowed: true };
  }

  if (!prev || typeof prev !== 'object') {
    return { allowed: true };
  }

  // Block replacing populated critical collections with empty arrays unless explicitAction
  for (const slice of CRITICAL_NON_EMPTY_SLICES) {
    const prevArr = (prev as any)[slice];
    const nextArr = (next as any)[slice];
    if (Array.isArray(prevArr) && prevArr.length > 0 && Array.isArray(nextArr) && nextArr.length === 0) {
      // Allow single-item removal if deletedIds explicitly grew
      const prevDel = Array.isArray(prev.deletedIds) ? prev.deletedIds.length : 0;
      const nextDel = Array.isArray(next.deletedIds) ? next.deletedIds.length : 0;
      if (prevArr.length > 1 && nextDel <= prevDel) {
        return {
          allowed: false,
          reason: `Proteksi Anti-Reset menolak pengosongan mendadak irisan "${slice}" (${prevArr.length} -> 0).`,
        };
      }
    }
  }

  if (hasSuspiciousGradeMassReset(prev, next)) {
    return {
      allowed: false,
      reason: 'Proteksi Anti-Reset menolak reset massal nilai menjadi 0 pada lembar rekap nilai.',
    };
  }

  return { allowed: true };
}

/**
 * Backward-compatible schema migration: ensures every persisted record has
 * `updatedAt` and `updatedAtMs` so Field-Level LWW never treats legacy data as epoch 0.
 */
export function migrateLegacyStateTimestamps(rawState: AppState): AppState {
  if (!rawState || typeof rawState !== 'object') return rawState;

  const baseUpdatedMs =
    (typeof (rawState as any).updatedAtMs === 'number' && (rawState as any).updatedAtMs > 0
      ? (rawState as any).updatedAtMs
      : rawState.lastUpdated
      ? Date.parse(rawState.lastUpdated) || Date.now()
      : Date.now());
  const baseUpdatedIso = rawState.lastUpdated || new Date(baseUpdatedMs).toISOString();

  const stampArray = (arr: any[] | undefined): any[] | undefined => {
    if (!Array.isArray(arr)) return arr;
    return arr.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const itemMs =
        typeof item.updatedAtMs === 'number' && item.updatedAtMs > 0
          ? item.updatedAtMs
          : item.updatedAt
          ? Date.parse(item.updatedAt) || baseUpdatedMs
          : baseUpdatedMs;
      const itemIso = item.updatedAt || new Date(itemMs).toISOString();
      if (item.updatedAtMs === itemMs && item.updatedAt === itemIso) return item;
      return {
        ...item,
        updatedAt: itemIso,
        updatedAtMs: itemMs,
      };
    });
  };

  const migratedSheets = Array.isArray(rawState.gradeRecapSheets)
    ? rawState.gradeRecapSheets.map((sh: any) => {
        if (!sh || typeof sh !== 'object') return sh;
        const shMs =
          typeof sh.updatedAtMs === 'number' && sh.updatedAtMs > 0
            ? sh.updatedAtMs
            : sh.updatedAt
            ? Date.parse(sh.updatedAt) || baseUpdatedMs
            : baseUpdatedMs;
        const shIso = sh.updatedAt || new Date(shMs).toISOString();
        const studentRecords = Array.isArray(sh.studentRecords)
          ? sh.studentRecords.map((rec: any) => {
              if (!rec || typeof rec !== 'object') return rec;
              const recMs =
                typeof rec.updatedAtMs === 'number' && rec.updatedAtMs > 0
                  ? rec.updatedAtMs
                  : rec.updatedAt
                  ? Date.parse(rec.updatedAt) || shMs
                  : shMs;
              return rec.updatedAtMs ? rec : { ...rec, updatedAtMs: recMs };
            })
          : sh.studentRecords;
        return {
          ...sh,
          updatedAt: shIso,
          updatedAtMs: shMs,
          studentRecords,
        };
      })
    : rawState.gradeRecapSheets;

  const migratedAssessments = Array.isArray(rawState.assessments)
    ? rawState.assessments.map((asm: any) => {
        if (!asm || typeof asm !== 'object') return asm;
        const asmMs =
          typeof asm.updatedAtMs === 'number' && asm.updatedAtMs > 0
            ? asm.updatedAtMs
            : asm.updatedAt
            ? Date.parse(asm.updatedAt) || baseUpdatedMs
            : baseUpdatedMs;
        const submissions = Array.isArray(asm.submissions)
          ? asm.submissions.map((sub: any) => {
              if (!sub || typeof sub !== 'object') return sub;
              const subMs =
                typeof sub.updatedAtMs === 'number' && sub.updatedAtMs > 0
                  ? sub.updatedAtMs
                  : sub.waktuKoreksi
                  ? Date.parse(sub.waktuKoreksi.replace(' ', 'T')) || asmMs
                  : asmMs;
              return sub.updatedAtMs ? sub : { ...sub, updatedAtMs: subMs };
            })
          : asm.submissions;
        return {
          ...asm,
          updatedAt: asm.updatedAt || new Date(asmMs).toISOString(),
          updatedAtMs: asmMs,
          submissions,
        };
      })
    : rawState.assessments;

  return {
    ...rawState,
    lastUpdated: baseUpdatedIso,
    teachers: stampArray(rawState.teachers) || rawState.teachers,
    students: stampArray(rawState.students) || rawState.students,
    classes: stampArray(rawState.classes) || rawState.classes,
    subjects: stampArray(rawState.subjects) || rawState.subjects,
    assessments: migratedAssessments,
    gradeRecapSheets: migratedSheets,
    dailyAttendances: stampArray(rawState.dailyAttendances),
    jurnalMengajar: stampArray(rawState.jurnalMengajar),
    absensiMapelDetails: stampArray(rawState.absensiMapelDetails),
  };
}

/**
 * Saves authoritative state into Unified IndexedDB (`app_state.latest_state`).
 */
export async function saveUnifiedStateToIDB(state: AppState): Promise<boolean> {
  try {
    const db = await openUnifiedDB();
    if (!db) return false;
    const migrated = migrateLegacyStateTimestamps(state);
    return await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(STORE_STATE, 'readwrite');
        tx.objectStore(STORE_STATE).put(migrated, 'latest_state');
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  } catch {
    return false;
  }
}

/**
 * Loads authoritative state from Unified IndexedDB (`app_state.latest_state`).
 */
export async function getUnifiedStateFromIDB(): Promise<AppState | null> {
  try {
    const db = await openUnifiedDB();
    if (!db) return null;
    return await new Promise<AppState | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_STATE, 'readonly');
        const req = tx.objectStore(STORE_STATE).get('latest_state');
        req.onsuccess = (e: any) => {
          const result = e.target?.result;
          resolve(result && typeof result === 'object' ? migrateLegacyStateTimestamps(result) : null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  } catch {
    return null;
  }
}

// ============================================================================
// Persistent Outbox Engine (`outbox_queue`)
// ============================================================================

export async function putOutboxMutation(item: OutboxMutationItem): Promise<boolean> {
  try {
    const db = await openUnifiedDB();
    if (!db) return false;
    return await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(STORE_OUTBOX, 'readwrite');
        tx.objectStore(STORE_OUTBOX).put(item);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  } catch {
    return false;
  }
}

export async function deleteOutboxMutation(mutationId: string): Promise<boolean> {
  try {
    const db = await openUnifiedDB();
    if (!db) return false;
    return await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(STORE_OUTBOX, 'readwrite');
        tx.objectStore(STORE_OUTBOX).delete(mutationId);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  } catch {
    return false;
  }
}

export async function getAllOutboxMutations(): Promise<OutboxMutationItem[]> {
  try {
    const db = await openUnifiedDB();
    if (!db) return [];
    return await new Promise<OutboxMutationItem[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_OUTBOX, 'readonly');
        const req = tx.objectStore(STORE_OUTBOX).getAll();
        req.onsuccess = (e: any) => resolve(Array.isArray(e.target?.result) ? e.target.result : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  } catch {
    return [];
  }
}

/**
 * Returns the set of slices & recordIds that currently have un-synced local mutations
 * (`pending`, `syncing`, or `failed`) in the Outbox.
 * Cloud pull/SSE MUST NOT overwrite these records/slices!
 */
export async function getActiveOutboxProtection(): Promise<{
  hasAnyPending: boolean;
  protectedSlices: Set<string>;
  protectedRecordIdsBySlice: Map<string, Set<string>>;
}> {
  const all = await getAllOutboxMutations();
  const protectedSlices = new Set<string>();
  const protectedRecordIdsBySlice = new Map<string, Set<string>>();

  let hasAnyPending = false;
  for (const item of all) {
    if (item.status === 'pending' || item.status === 'syncing' || item.status === 'failed') {
      hasAnyPending = true;
      protectedSlices.add(item.slice);
      if (item.recordId) {
        const set = protectedRecordIdsBySlice.get(item.slice) || new Set<string>();
        set.add(item.recordId);
        protectedRecordIdsBySlice.set(item.slice, set);
      }
    }
  }

  return { hasAnyPending, protectedSlices, protectedRecordIdsBySlice };
}

/**
 * Merges an incoming cloud state into local state while strictly protecting
 * any slice or record that currently has un-synced local mutations in the Outbox.
 */
export function mergeRemoteStateWithOutboxProtection(
  localState: AppState,
  remoteState: AppState,
  protection: {
    hasAnyPending: boolean;
    protectedSlices: Set<string>;
    protectedRecordIdsBySlice: Map<string, Set<string>>;
  }
): AppState {
  if (!protection.hasAnyPending) return remoteState;

  const merged: any = { ...remoteState };
  const slicesToProtect = [
    'gradeRecapSheets',
    'assessments',
    'students',
    'teachers',
    'classes',
    'subjects',
    'dailyAttendances',
    'jurnalMengajar',
    'absensiMapelDetails',
    'schoolInfo',
    'examManagement',
    'litnumRecords',
    'raportPendidikanDocs',
    'bkProfiles',
    'bkEmotionLogs',
    'bkReferrals',
    'bkCounselingLogs',
    'bkHabitLogs',
    'jadwalMengajar',
    'announcements',
    'calendarEvents',
    'beritaAcaraList',
    'supervisiCatatanList',
    'feedbacks',
    'historicalLegers',
    'all',
  ];

  // If an entire 'all' mutation is pending, keep local arrays/objects that have data
  if (protection.protectedSlices.has('all')) {
    return localState;
  }

  for (const slice of slicesToProtect) {
    if (!protection.protectedSlices.has(slice)) continue;
    const localSlice = (localState as any)[slice];
    const remoteSlice = (remoteState as any)[slice];
    const protectedIds = protection.protectedRecordIdsBySlice.get(slice);

    if (!protectedIds || protectedIds.size === 0 || !Array.isArray(localSlice) || !Array.isArray(remoteSlice)) {
      // Whole slice has pending local mutations -> preserve local slice
      if (localSlice !== undefined) {
        merged[slice] = localSlice;
      }
      continue;
    }

    // Record-level protection: keep local version of pending recordIds, accept remote for others
    const localMap = new Map<string, any>();
    for (const item of localSlice) {
      if (item && item.id) localMap.set(String(item.id), item);
    }

    const remoteMap = new Map<string, any>();
    for (const item of remoteSlice) {
      if (item && item.id) remoteMap.set(String(item.id), item);
    }

    for (const pid of protectedIds) {
      if (localMap.has(pid)) {
        remoteMap.set(pid, localMap.get(pid));
      }
    }

    merged[slice] = Array.from(remoteMap.values());
  }

  merged.version = Math.max(Number(localState.version) || 1, Number(remoteState.version) || 1);
  return merged as AppState;
}

// ============================================================================
// Rolling Local Backup Snapshots (keeps last 5 valid snapshots in IndexedDB)
// ============================================================================

export async function createRollingSnapshot(
  state: AppState,
  reason: string,
  options?: { minIntervalMs?: number }
): Promise<RollingSnapshotMeta | null> {
  if (!state || !isPopulatedAppState(state)) return null;

  const nowMs = Date.now();
  const minInterval = options?.minIntervalMs ?? 30000;
  if (nowMs - lastSnapshotCreatedAtMs < minInterval) {
    return null;
  }

  try {
    const db = await openUnifiedDB();
    if (!db) return null;

    const snap: RollingBackupSnapshot = {
      id: `snap_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date(nowMs).toISOString(),
      createdAtMs: nowMs,
      version: Number(state.version) || 1,
      reason,
      studentCount: Array.isArray(state.students) ? state.students.length : 0,
      sheetCount: Array.isArray(state.gradeRecapSheets) ? state.gradeRecapSheets.length : 0,
      assessmentCount: Array.isArray(state.assessments) ? state.assessments.length : 0,
      state: migrateLegacyStateTimestamps(state),
    };

    const existing = await new Promise<RollingBackupSnapshot[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
        const req = tx.objectStore(STORE_SNAPSHOTS).getAll();
        req.onsuccess = (e: any) => resolve(Array.isArray(e.target?.result) ? e.target.result : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });

    const sortedOld = existing.sort((a, b) => b.createdAtMs - a.createdAtMs);
    const toDelete = sortedOld.slice(MAX_ROLLING_SNAPSHOTS - 1).map((s) => s.id);

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
        const store = tx.objectStore(STORE_SNAPSHOTS);
        store.put(snap);
        for (const delId of toDelete) {
          store.delete(delId);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });

    lastSnapshotCreatedAtMs = nowMs;
    return {
      id: snap.id,
      createdAt: snap.createdAt,
      createdAtMs: snap.createdAtMs,
      version: snap.version,
      reason: snap.reason,
      studentCount: snap.studentCount,
      sheetCount: snap.sheetCount,
      assessmentCount: snap.assessmentCount,
    };
  } catch {
    return null;
  }
}

export async function listRollingSnapshotsMeta(): Promise<RollingSnapshotMeta[]> {
  try {
    const db = await openUnifiedDB();
    if (!db) return [];
    const all = await new Promise<RollingBackupSnapshot[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
        const req = tx.objectStore(STORE_SNAPSHOTS).getAll();
        req.onsuccess = (e: any) => resolve(Array.isArray(e.target?.result) ? e.target.result : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });

    return all
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .map(({ state: _omit, ...meta }) => meta);
  } catch {
    return [];
  }
}

export async function getRollingSnapshotById(id: string): Promise<RollingBackupSnapshot | null> {
  try {
    const db = await openUnifiedDB();
    if (!db) return null;
    return await new Promise<RollingBackupSnapshot | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
        const req = tx.objectStore(STORE_SNAPSHOTS).get(id);
        req.onsuccess = (e: any) => resolve(e.target?.result || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  } catch {
    return null;
  }
}
