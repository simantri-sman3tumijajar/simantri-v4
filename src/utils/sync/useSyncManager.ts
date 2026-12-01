/**
 * React Hooks for SyncManager Integration
 * 
 * Provides:
 * - useSyncStatus: Real-time network speed, tier, queue size, and sync state
 * - useOptimisticMutation: Helper for performing optimistic UI mutations with automated cloud persistence
 */

import { useState, useEffect, useCallback } from 'react';
import { syncManager, SyncEngineStatus } from './SyncManager';
import { adaptiveNetworkMonitor, NetworkTelemetry } from './AdaptiveNetworkMonitor';
import { SYNC_PRIORITIES, SyncPriority } from './TransactionalSyncQueue';

export function useSyncStatus() {
  const [status, setStatus] = useState<SyncEngineStatus | null>(null);
  const [telemetry, setTelemetry] = useState<NetworkTelemetry>(() => adaptiveNetworkMonitor.getTelemetry());

  useEffect(() => {
    const unsubManager = syncManager.subscribe(setStatus);
    const unsubTelemetry = adaptiveNetworkMonitor.subscribe(setTelemetry);

    return () => {
      unsubManager();
      unsubTelemetry();
    };
  }, []);

  const forceSync = useCallback(() => {
    return syncManager.triggerFlush(true);
  }, []);

  const setNetworkPreference = useCallback((pref: 'auto' | 'high_speed' | 'balanced' | 'ultra_saver') => {
    adaptiveNetworkMonitor.setUserPreference(pref);
  }, []);

  return {
    status,
    telemetry,
    forceSync,
    setNetworkPreference,
    isOnline: telemetry.isOnline,
    tier: telemetry.tier,
    isSyncing: status?.state === 'syncing',
    pendingCount: status?.pendingCount || 0,
  };
}

export function useOptimisticMutation() {
  const mutate = useCallback(
    async <T>(params: {
      slice: string;
      entityId?: string;
      action?: 'UPSERT' | 'DELETE' | 'PATCH';
      payload: T;
      priority?: SyncPriority;
      immediate?: boolean;
      onOptimisticApply?: () => void;
    }) => {
      return syncManager.mutate({
        slice: params.slice,
        entityId: params.entityId,
        action: params.action,
        payload: params.payload,
        priority: params.priority || SYNC_PRIORITIES.NORMAL,
        immediate: params.immediate,
        onLocalApplied: params.onOptimisticApply,
      });
    },
    []
  );

  return { mutate, PRIORITIES: SYNC_PRIORITIES };
}
