/**
 * Universal Real-Time Data Synchronization & Network-Adaptive Engine
 * Core TypeScript Definitions & Protocol Specifications
 * 
 * SMAN 3 Tumijajar - SiMantri Enterprise Architecture
 */

export type SyncAction = 'CREATE' | 'UPDATE' | 'DELETE' | 'PATCH' | 'BATCH';

export type SyncSource = 'local' | 'tab' | 'cloud' | 'offline_replay';

export type SyncPriority = 'CRITICAL' | 'HIGH' | 'NORMAL' | 'LOW';

export type RealtimeProviderType = 'local' | 'sse' | 'websocket' | 'supabase' | 'auto';

export type NetworkAdaptiveTier = 'TIER_HIGH_SPEED' | 'TIER_BALANCED' | 'TIER_CONSTRAINED' | 'TIER_OFFLINE';

export interface EntityDeltaPatch<T = any> {
  id: string;
  changedFields: Partial<T>;
  fieldTimestamps: Record<string, number>;
  updatedAtMs: number;
}

/**
 * Compact Delta Payload so slow/congested cellular links only transmit modified records/fields.
 */
export interface DeltaPatchPayload<T = any> {
  mode: 'delta' | 'full';
  upserts?: T[];
  deletedIds?: string[];
  changedFields?: Record<string, any>;
  entityPatches?: EntityDeltaPatch<T>[];
}

/**
 * Standardized metadata attached to every single mutation event across SiMantri.
 * Enables zero-conflict Field-Level Last-Write-Wins (LWW) and distributed causality tracking.
 */
export interface SyncMetadata {
  id: string; // Unique Mutation UUID
  txId?: string; // Globally unique idempotent transaction ID
  updatedAt: string; // ISO 8601 string with millisecond precision (e.g. 2026-11-09T06:40:00.123Z)
  updatedAtMs?: number; // Server/client monotonic millisecond epoch
  timestamp: number; // Unix epoch milliseconds
  deviceId: string; // Persistent UUID identifying the physical machine/device
  tabId: string; // Ephemeral identifier for this specific browser tab/window
  version: number; // Monotonically increasing logical counter
  fieldTimestamps?: Record<string, number>; // Field-level LWW timestamps for object slices
  checksum?: string; // CRC32/Adler32 payload digest for data integrity
}

/**
 * Core payload representation for any state mutation.
 */
export interface SyncPayload<T = any> {
  slice: string; // Target slice name: 'teachers' | 'students' | 'assessments' | 'classes' | 'schoolInfo' | etc.
  entityId?: string; // Specific ID of the record being mutated (if applicable)
  action: SyncAction;
  data: T; // Full entity/slice or compact delta object
  delta?: DeltaPatchPayload<T>; // Compact delta patch representation (used on transport & coalescing)
  previousData?: Partial<T>; // For optimistic UI rollback if write fails
}

/**
 * Event transmitted across Cross-Tab BroadcastChannel, SSE, and Cloud Real-Time buses.
 */
export interface SyncEvent<T = any> {
  metadata: SyncMetadata;
  payload: SyncPayload<T>;
  source: SyncSource;
}

/**
 * Persistent sync cursor tracked across page reloads for zero-full-fetch delta resumption.
 */
export interface SyncCursor {
  lastSyncedAtMs: number;
  version: number;
  etag?: string;
}

/**
 * Real-time network telemetry measured from Network Information API & active RTT probes.
 */
export interface NetworkStatus {
  tier: NetworkAdaptiveTier;
  isOnline: boolean;
  effectiveType: 'slow-2g' | '2g' | '3g' | '4g' | 'wifi' | 'unknown';
  downlinkMbps: number;
  rttMs: number;
  jitterMs: number;
  saveData: boolean;
  speedLabel: string;
  recommendedDebounceMs: number;
  recommendedBatchWindowMs: number;
  maxBatchSize: number;
  lastProbeTimestamp: number;
}

/**
 * Item waiting in offline-first persistent queue (IndexedDB/LocalStorage).
 */
export interface QueueItem<T = any> {
  id: string; // Queue UUID
  event: SyncEvent<T>;
  status: 'PENDING' | 'IN_FLIGHT' | 'COMMITTED' | 'FAILED';
  priority: SyncPriority;
  retryCount: number;
  maxRetries: number;
  createdAt: number;
  scheduledAt: number;
  lastError?: string;
}

/**
 * Result of conflict resolution between two concurrent updates.
 */
export interface ConflictResolution<T = any> {
  winner: 'local' | 'remote' | 'merged';
  resolvedData: T;
  reason: string;
  appliedAt: string;
}

/**
 * Global Sync Engine State reported internally.
 */
export interface SyncEngineStatus {
  state: 'synced' | 'syncing' | 'queued' | 'offline' | 'error';
  isOnline: boolean;
  tier: NetworkAdaptiveTier;
  speedLabel: string;
  rttMs: number;
  pendingCount: number;
  lastSyncTime: string;
  activeProvider: RealtimeProviderType;
  consecutiveFailures: number;
  isDataSaverActive: boolean;
}

export type SyncEventListener = (event: SyncEvent) => void;
export type SyncStatusListener = (status: SyncEngineStatus) => void;
