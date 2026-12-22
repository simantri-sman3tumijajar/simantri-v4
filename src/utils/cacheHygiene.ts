/**
 * SiMantri Safe Cache & System Hygiene Engine
 *
 * Manages versioned automatic cleanup of stale browser caches, obsolete IndexedDB stores,
 * orphaned localStorage/sessionStorage keys, corrupt JSON entries, and outdated Service Worker caches.
 *
 * STRICT SAFETY GUARANTEE:
 * - NEVER deletes cloud database records.
 * - NEVER wipes active unsynced offline queues / outbox databases (`smantri_unified_db_v1`,
 *   `simantri_offline_queue_v3`, `simantri_offline_cbt_db`, `simantri_sync_engine_v2`).
 * - Preserves device identity (`simantri_device_id`), active user preferences, and active session
 *   unless explicitly invalidated or logged out.
 */

export const SIMANTRI_CACHE_VERSION = '2026.12.21-auth-sync-v4.1';
const CACHE_VERSION_STORAGE_KEY = 'simantri_cache_version';
const ACTIVE_SW_CACHE_NAME = 'simantri-cache-v4.1.0';

// Explicit whitelist of active localStorage keys that must be preserved during routine hygiene
const LOCAL_STORAGE_WHITELIST = new Set<string>([
  CACHE_VERSION_STORAGE_KEY,
  'simantri_device_id',
  'smantri_user_id',
  'smantri_user_profile',
  'smantri_active_user_profile',
  'smantri_session_expires',
  'smantri_last_user_info_id',
  'smantri_last_user_info',
  'smantri_active_student',
  'simantri_student_token',
  'smantri_selected_module',
  'smantri_last_view',
  'smantri_last_assessment_id',
  'smantri_intended_path',
  'smantri_cloud_state',
  'smantri_app_state',
  'smantri_last_synced_time',
  'smantri_teacher_photos_cache',
  'smantri_teacher_view_mode',
  'smantri_data_saver_mode',
  'smantri_network_preference',
  'smantri_selected_language',
  'smantri_proctor_security_pin',
  'simantri_workstation_meta',
  'simantri_active_exam_broadcast',
  'smantri_tugas_harian_list',
  // Protected offline sync queues (NEVER wipe during automatic hygiene)
  'smantri_adaptive_sync_queue',
  'simantri_queue_backup',
  'smantri_autosave_index_v2',
]);

// Explicit prefix whitelist for dynamic legitimate keys
const LOCAL_STORAGE_WHITELIST_PREFIXES = [
  'smantri_autosave_v2_',
  'simantri_cbt_',
  'smantri_cbt_',
  'simantri_presence_',
];

// Known obsolete / legacy localStorage keys always safe to remove
const LEGACY_KEYS_ALWAYS_PURGE = new Set<string>([
  'smantri_pending_sync',
  'smantri_last_sync_error',
  'smantri_temp_debug',
  'smantri_old_cache',
]);

// Keys that MUST contain valid JSON if present
const JSON_VALIDATED_KEYS = new Set<string>([
  'smantri_user_profile',
  'smantri_active_user_profile',
  'smantri_last_user_info',
  'smantri_active_student',
  'smantri_cloud_state',
  'smantri_app_state',
  'smantri_adaptive_sync_queue',
  'simantri_queue_backup',
  'smantri_autosave_index_v2',
  'smantri_teacher_photos_cache',
  'simantri_workstation_meta',
  'simantri_active_exam_broadcast',
]);

// Protected IndexedDB databases (never delete during automatic hygiene)
const PROTECTED_IDB_NAMES = new Set<string>([
  'smantri_unified_db_v1',
  'simantri_offline_queue_v3',
  'simantri_offline_cbt_db',
  'simantri_sync_engine_v2',
  'smantri_offline_db',
  'simantri_realtime_store',
]);

// Known obsolete legacy IndexedDB databases safe to drop
const OBSOLETE_IDB_NAMES = [
  'simantri_offline_queue_v1',
  'simantri_offline_queue_v2',
  'simantri_sync_engine_v1',
  'smantri_cache_db',
  'smantri_legacy_db',
];

function isWhitelistedLocalKey(key: string): boolean {
  if (LOCAL_STORAGE_WHITELIST.has(key)) return true;
  return LOCAL_STORAGE_WHITELIST_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function isManagedPrefix(key: string): boolean {
  return key.startsWith('smantri_') || key.startsWith('simantri_');
}

export interface CacheHygieneReport {
  versionUpdated: boolean;
  removedLocalKeys: string[];
  removedSessionKeys: string[];
  corruptKeysRemoved: string[];
  removedCaches: string[];
  deletedObsoleteDatabases: string[];
  timestamp: number;
}

/**
 * Removes corrupt JSON entries, legacy residues, and orphaned smantri_/simantri_ keys.
 * Also drops stale Cache Storage buckets and obsolete IndexedDB databases.
 */
export function runStartupCacheHygiene(): CacheHygieneReport {
  const report: CacheHygieneReport = {
    versionUpdated: false,
    removedLocalKeys: [],
    removedSessionKeys: [],
    corruptKeysRemoved: [],
    removedCaches: [],
    deletedObsoleteDatabases: [],
    timestamp: Date.now(),
  };

  if (typeof window === 'undefined') return report;

  try {
    const prevVersion = localStorage.getItem(CACHE_VERSION_STORAGE_KEY);
    const isVersionUpgrade = prevVersion !== SIMANTRI_CACHE_VERSION;
    report.versionUpdated = isVersionUpgrade;

    // 1. Scan localStorage for legacy, orphan, temp, or corrupt JSON keys
    const localKeysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;

      if (
        LEGACY_KEYS_ALWAYS_PURGE.has(key) ||
        key.startsWith('smantri_temp_') ||
        key.startsWith('smantri_cache_') ||
        key.startsWith('smantri_draft_')
      ) {
        localKeysToRemove.push(key);
        continue;
      }

      // Check corrupt JSON on critical keys
      if (JSON_VALIDATED_KEYS.has(key)) {
        const raw = localStorage.getItem(key);
        if (raw !== null && raw.trim() !== '') {
          try {
            JSON.parse(raw);
          } catch {
            localKeysToRemove.push(key);
            report.corruptKeysRemoved.push(key);
            continue;
          }
        }
      }

      // Remove unwhitelisted stale SiMantri keys on version upgrade
      if (isVersionUpgrade && isManagedPrefix(key) && !isWhitelistedLocalKey(key)) {
        localKeysToRemove.push(key);
      }
    }

    for (const key of localKeysToRemove) {
      try {
        localStorage.removeItem(key);
        report.removedLocalKeys.push(key);
      } catch {}
    }

    // 2. Check for zombie/expired session state
    try {
      const expiresRaw = localStorage.getItem('smantri_session_expires');
      if (expiresRaw) {
        const expMs = Number(expiresRaw) || Date.parse(expiresRaw);
        if (Number.isFinite(expMs) && expMs > 0 && expMs < Date.now()) {
          ['smantri_user_id', 'smantri_user_profile', 'smantri_active_user_profile', 'smantri_session_expires'].forEach((k) => {
            try { localStorage.removeItem(k); } catch {}
            try { sessionStorage.removeItem(k); } catch {}
          });
          report.removedLocalKeys.push('expired_session');
        }
      }

      // Sync mismatch: if smantri_active_user_profile exists without matching smantri_user_id, clear it
      const savedId = sessionStorage.getItem('smantri_user_id') || localStorage.getItem('smantri_user_id');
      const activeProfRaw = localStorage.getItem('smantri_active_user_profile');
      if (activeProfRaw) {
        if (!savedId) {
          localStorage.removeItem('smantri_active_user_profile');
          report.removedLocalKeys.push('smantri_active_user_profile');
        } else {
          try {
            const activeProf = JSON.parse(activeProfRaw);
            if (!activeProf || activeProf.id !== savedId) {
              localStorage.removeItem('smantri_active_user_profile');
              report.removedLocalKeys.push('smantri_active_user_profile');
            }
          } catch {
            localStorage.removeItem('smantri_active_user_profile');
            report.corruptKeysRemoved.push('smantri_active_user_profile');
          }
        }
      }
    } catch {}

    // 3. Clean stale temp keys in sessionStorage
    const sessionKeysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (!key) continue;
      if (key.startsWith('smantri_temp_') || key.startsWith('smantri_cache_')) {
        sessionKeysToRemove.push(key);
      }
    }
    for (const key of sessionKeysToRemove) {
      try {
        sessionStorage.removeItem(key);
        report.removedSessionKeys.push(key);
      } catch {}
    }

    // 4. On version upgrade, clear stale local state snapshot so app hydrates cleanly from cloud D1
    if (isVersionUpgrade) {
      // Only clear cloud state cache snapshot — NEVER delete offline outbox queues
      try {
        localStorage.removeItem('smantri_cloud_state');
        localStorage.removeItem('smantri_app_state');
        report.removedLocalKeys.push('smantri_cloud_state', 'smantri_app_state');
      } catch {}
      localStorage.setItem(CACHE_VERSION_STORAGE_KEY, SIMANTRI_CACHE_VERSION);
    }

    // 5. Async non-blocking Cache Storage & Service Worker refresh
    if (isVersionUpgrade) {
      purgeObsoleteCachesAndUpdateSW(report).catch(() => {});
      purgeObsoleteIndexedDBs(report).catch(() => {});
    }

    if (report.removedLocalKeys.length > 0 || report.corruptKeysRemoved.length > 0 || report.versionUpdated) {
      console.info('[CacheHygiene] Startup cleanup completed', {
        version: SIMANTRI_CACHE_VERSION,
        versionUpdated: report.versionUpdated,
        removedCount: report.removedLocalKeys.length,
        corruptCount: report.corruptKeysRemoved.length,
      });
    }
  } catch (err) {
    console.warn('[CacheHygiene] Non-fatal startup hygiene warning:', err);
  }

  return report;
}

async function purgeObsoleteCachesAndUpdateSW(report?: CacheHygieneReport): Promise<void> {
  if (typeof window === 'undefined') return;

  if ('caches' in window) {
    try {
      const keys = await caches.keys();
      await Promise.all(
        keys.map(async (key) => {
          if (key !== ACTIVE_SW_CACHE_NAME) {
            await caches.delete(key);
            report?.removedCaches.push(key);
          }
        })
      );
    } catch {}
  }

  if ('serviceWorker' in navigator) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        regs.map(async (reg) => {
          try {
            await reg.update();
          } catch {}
        })
      );
    } catch {}
  }
}

async function purgeObsoleteIndexedDBs(report?: CacheHygieneReport): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return;

  for (const name of OBSOLETE_IDB_NAMES) {
    if (PROTECTED_IDB_NAMES.has(name)) continue;
    try {
      indexedDB.deleteDatabase(name);
      report?.deletedObsoleteDatabases.push(name);
    } catch {}
  }
}

/**
 * User-triggered safe utility: "Bersihkan Cache & Sinkron Ulang"
 * Clears local state caches, obsolete SW caches, and temporary keys while protecting
 * pending offline queues (outbox) and NEVER deleting cloud data.
 * Optionally reloads fresh state from cloud endpoint and returns the result.
 */
export async function forceCleanCacheAndResync(options?: {
  reloadPage?: boolean;
  preserveSession?: boolean;
}): Promise<{
  success: boolean;
  message: string;
  freshTeachersCount?: number;
}> {
  if (typeof window === 'undefined') {
    return { success: false, message: 'Hanya dapat dijalankan di browser.' };
  }

  try {
    // 1. Purge stale caches & legacy keys (preserves outbox queues & device ID)
    const keysToPurge = [
      'smantri_cloud_state',
      'smantri_app_state',
      'smantri_pending_sync',
      'smantri_last_sync_error',
      'smantri_last_synced_time',
      'smantri_teacher_photos_cache',
    ];
    if (!options?.preserveSession) {
      keysToPurge.push(
        'smantri_user_id',
        'smantri_user_profile',
        'smantri_active_user_profile',
        'smantri_session_expires',
        'smantri_selected_module',
        'smantri_last_view'
      );
    }

    for (const k of keysToPurge) {
      try { localStorage.removeItem(k); } catch {}
      if (!options?.preserveSession) {
        try { sessionStorage.removeItem(k); } catch {}
      }
    }

    // Also clear any temp/cache/draft keys
    const dynamicRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith('smantri_temp_') || k.startsWith('smantri_cache_') || k.startsWith('smantri_draft_'))) {
        dynamicRemove.push(k);
      }
    }
    dynamicRemove.forEach((k) => {
      try { localStorage.removeItem(k); } catch {}
    });

    // 2. Delete ALL Cache Storage entries so Cloudflare's latest bundles activate immediately
    if ('caches' in window) {
      try {
        const cacheKeys = await caches.keys();
        await Promise.all(cacheKeys.map((k) => caches.delete(k)));
      } catch {}
    }

    // 3. Unregister stale service workers & update active ones
    if ('serviceWorker' in navigator) {
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => {})));
      } catch {}
    }

    // 4. Purge obsolete legacy IndexedDBs (never touches active outbox DBs)
    await purgeObsoleteIndexedDBs();

    // 5. Update cache version stamp
    localStorage.setItem(CACHE_VERSION_STORAGE_KEY, SIMANTRI_CACHE_VERSION);

    // 6. Verify fresh cloud fetch (if online)
    let freshTeachersCount: number | undefined;
    if (navigator.onLine) {
      try {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 10000);
        const res = await fetch(`/api/state/teachers?_t=${Date.now()}`, {
          cache: 'no-store',
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            Pragma: 'no-cache',
          },
        });
        clearTimeout(tid);
        if (res.ok) {
          const json = await res.json().catch(() => null);
          if (json?.success && Array.isArray(json.teachers)) {
            freshTeachersCount = json.teachers.length;
          }
        }
      } catch {}
    }

    if (options?.reloadPage) {
      window.location.reload();
    }

    return {
      success: true,
      freshTeachersCount,
      message:
        typeof freshTeachersCount === 'number'
          ? `Cache dibersihkan & data cloud tersinkron (${freshTeachersCount} akun GTK aktif).`
          : 'Cache lokal berhasil dibersihkan. Silakan masuk kembali atau lanjutkan.',
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || 'Gagal membersihkan cache lokal.',
    };
  }
}
