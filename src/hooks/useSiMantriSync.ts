/**
 * Universal Real-Time Data Synchronization - Layer 4: Master React Hook
 * 
 * Provides unified, seamless integration across:
 * - Layer 1: Cross-Tab Zero-Latency BroadcastChannel
 * - Layer 2: Global Cloud Delta Stream (SSE / Edge API / WebSocket)
 * - Layer 3: Network-Adaptive Offline-First Queue with LWW Conflict Resolution
 * 
 * Includes high-level table mutators for all core SiMantri features:
 * - Master Siswa, Guru, Kelas, Mapel
 * - Bank Asesmen, Soal & Nilai
 * - CBT & Ujian (Token, Sesi, Status Login)
 * - Supervisi, Berita Acara, BK, Kalender, & Pengumuman
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  SyncEvent,
  SyncAction,
  SyncPriority,
  NetworkStatus,
  SyncEngineStatus,
  RealtimeProviderType,
} from '../lib/sync-engine/types';
import { crossTabSyncEngine } from '../lib/sync-engine/crossTabSync';
import { cloudRealtimeSyncEngine } from '../lib/sync-engine/cloudRealtimeSync';
import { networkAdaptiveEngine } from '../lib/sync-engine/networkAdaptiveEngine';
import {
  Student,
  Teacher,
  Assessment,
  ClassItem,
  SubjectItem,
  SchoolInfo,
  Announcement,
  CalendarEvent,
  BeritaAcaraItem,
} from '../types';

export interface UseSiMantriSyncOptions {
  onRemoteMutation?: (event: SyncEvent) => void;
  sliceFilter?: string[];
}

export function useSiMantriSync(options?: UseSiMantriSyncOptions) {
  const [networkStatus, setNetworkStatus] = useState<NetworkStatus>(() =>
    networkAdaptiveEngine.getNetworkStatus()
  );
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [lastSyncTime, setLastSyncTime] = useState<string>(() =>
    new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
  );
  const [pendingCount, setPendingCount] = useState<number>(() =>
    networkAdaptiveEngine.getPendingQueueCount()
  );
  const [activeProvider, setActiveProvider] = useState<RealtimeProviderType>(() =>
    cloudRealtimeSyncEngine.getActiveProvider()
  );

  const optionsRef = useRef(options);
  optionsRef.current = options;

  // 1. Listen for cross-tab mutations (instant zero-ms latency)
  useEffect(() => {
    const unsubCrossTab = crossTabSyncEngine.subscribe((event: SyncEvent) => {
      // Check slice filter if specified
      if (
        optionsRef.current?.sliceFilter &&
        !optionsRef.current.sliceFilter.includes(event.payload.slice)
      ) {
        return;
      }

      setLastSyncTime(
        new Date(event.metadata.timestamp).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
      );
      if (optionsRef.current?.onRemoteMutation) {
        optionsRef.current.onRemoteMutation(event);
      }
    });

    return unsubCrossTab;
  }, []);

  // 2. Listen for global cloud delta streams (cross-device & worldwide)
  useEffect(() => {
    const unsubCloud = cloudRealtimeSyncEngine.subscribe((event: SyncEvent) => {
      // Check slice filter if specified
      if (
        optionsRef.current?.sliceFilter &&
        !optionsRef.current.sliceFilter.includes(event.payload.slice)
      ) {
        return;
      }

      setLastSyncTime(
        new Date(event.metadata.timestamp).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
      );
      if (optionsRef.current?.onRemoteMutation) {
        optionsRef.current.onRemoteMutation(event);
      }
    });

    return unsubCloud;
  }, []);

  // 3. Listen for adaptive network telemetry changes
  useEffect(() => {
    const unsubNet = networkAdaptiveEngine.subscribe((status) => {
      setNetworkStatus(status);
      setPendingCount(networkAdaptiveEngine.getPendingQueueCount());
      setActiveProvider(cloudRealtimeSyncEngine.getActiveProvider());
    });

    return unsubNet;
  }, []);

  /**
   * Primary mutation dispatcher:
   * 1. Optimistic UI: Apply immediately in memory.
   * 2. Layer 1: Broadcast to sibling tabs via BroadcastChannel (0ms).
   * 3. Layer 2 & 3: Dispatch to Cloud (<100ms) or enqueue in offline-first persistent queue.
   */
  const updateData = useCallback(
    async <T>(params: {
      slice: string;
      action: SyncAction;
      data: T;
      entityId?: string;
      priority?: SyncPriority;
      optimisticCallback?: () => void;
    }): Promise<boolean> => {
      const {
        slice,
        action,
        data,
        entityId,
        priority = 'NORMAL',
        optimisticCallback,
      } = params;

      // a) Step 1: Optimistic UI execution (0ms instant local rendering)
      if (optimisticCallback) {
        try {
          optimisticCallback();
        } catch (err) {
          console.warn('[useSiMantriSync] Optimistic UI execution warning:', err);
        }
      }

      const now = new Date();
      const timestamp = now.getTime();
      const updatedAt = now.toISOString();
      const eventId = `sync_${timestamp}_${Math.random().toString(36).substring(2, 9)}`;

      const syncEvent: SyncEvent<T> = {
        metadata: {
          id: eventId,
          updatedAt,
          timestamp,
          deviceId: crossTabSyncEngine.getDeviceId(),
          tabId: crossTabSyncEngine.getTabId(),
          version: timestamp,
        },
        payload: {
          slice,
          entityId,
          action,
          data,
        },
        source: 'local',
      };

      // b) Step 2: Instant cross-tab broadcast (0ms latency for all open tabs in this browser)
      crossTabSyncEngine.broadcast(syncEvent);

      // c) Step 3: Cloud synchronization with network-adaptive intelligence
      const currentNet = networkAdaptiveEngine.getNetworkStatus();
      setIsSyncing(true);

      if (currentNet.isOnline && currentNet.tier !== 'TIER_CONSTRAINED') {
        // High speed connection: attempt instant cloud publish
        try {
          const success = await cloudRealtimeSyncEngine.publish(syncEvent);
          if (!success) {
            // Fallback to queue if remote server momentarily failed
            await networkAdaptiveEngine.enqueueMutation(syncEvent, priority);
          }
        } catch {
          await networkAdaptiveEngine.enqueueMutation(syncEvent, priority);
        }
      } else {
        // Constrained network or offline: coalesce into transactional queue
        await networkAdaptiveEngine.enqueueMutation(syncEvent, priority);
      }

      setIsSyncing(false);
      setPendingCount(networkAdaptiveEngine.getPendingQueueCount());
      const formattedTime = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      setLastSyncTime(formattedTime);

      return true;
    },
    []
  );

  // =========================================================================
  // TYPED TABLE & ENTITY MUTATION HELPERS FOR ALL CORE SIMANTRI MODULES
  // =========================================================================

  /**
   * Real-Time Master Siswa Mutation
   */
  const syncStudent = useCallback(
    (action: SyncAction, student: Student | Student[], optimisticCallback?: () => void) => {
      const isBatch = Array.isArray(student);
      return updateData({
        slice: 'students',
        action,
        data: student,
        entityId: !isBatch ? (student as Student).id : undefined,
        priority: 'HIGH',
        optimisticCallback,
      });
    },
    [updateData]
  );

  /**
   * Real-Time Master Guru & GTK Mutation
   */
  const syncTeacher = useCallback(
    (action: SyncAction, teacher: Partial<Teacher> | Partial<Teacher>[], optimisticCallback?: () => void) => {
      const isBatch = Array.isArray(teacher);
      return updateData({
        slice: 'teachers',
        action,
        data: teacher,
        entityId: !isBatch ? (teacher as Teacher).id : undefined,
        priority: 'HIGH',
        optimisticCallback,
      });
    },
    [updateData]
  );

  /**
   * Real-Time Bank Asesmen & Soal Mutation
   */
  const syncAssessment = useCallback(
    (action: SyncAction, assessment: Assessment | Assessment[], optimisticCallback?: () => void) => {
      const isBatch = Array.isArray(assessment);
      return updateData({
        slice: 'assessments',
        action,
        data: assessment,
        entityId: !isBatch ? (assessment as Assessment).id : undefined,
        priority: 'HIGH',
        optimisticCallback,
      });
    },
    [updateData]
  );

  /**
   * Real-Time Master Kelas & Rombel Mutation
   */
  const syncClass = useCallback(
    (action: SyncAction, classItem: ClassItem | ClassItem[], optimisticCallback?: () => void) => {
      const isBatch = Array.isArray(classItem);
      return updateData({
        slice: 'classes',
        action,
        data: classItem,
        entityId: !isBatch ? (classItem as ClassItem).id : undefined,
        priority: 'NORMAL',
        optimisticCallback,
      });
    },
    [updateData]
  );

  /**
   * Real-Time Master Mata Pelajaran Mutation
   */
  const syncSubject = useCallback(
    (action: SyncAction, subjectItem: SubjectItem | SubjectItem[], optimisticCallback?: () => void) => {
      const isBatch = Array.isArray(subjectItem);
      return updateData({
        slice: 'subjects',
        action,
        data: subjectItem,
        entityId: !isBatch ? (subjectItem as SubjectItem).id : undefined,
        priority: 'NORMAL',
        optimisticCallback,
      });
    },
    [updateData]
  );

  /**
   * Real-Time School Info & Global Settings Mutation
   */
  const syncSchoolInfo = useCallback(
    (schoolInfo: Partial<SchoolInfo>, optimisticCallback?: () => void) => {
      return updateData({
        slice: 'schoolInfo',
        action: 'PATCH',
        data: schoolInfo,
        priority: 'CRITICAL',
        optimisticCallback,
      });
    },
    [updateData]
  );

  /**
   * Real-Time CBT Management & Token Config Mutation
   */
  const syncExamManagement = useCallback(
    (examManagementSlice: any, optimisticCallback?: () => void) => {
      return updateData({
        slice: 'examManagement',
        action: 'PATCH',
        data: examManagementSlice,
        priority: 'CRITICAL',
        optimisticCallback,
      });
    },
    [updateData]
  );

  /**
   * Real-Time Pengumuman Mutation
   */
  const syncAnnouncement = useCallback(
    (action: SyncAction, announcement: Announcement, optimisticCallback?: () => void) => {
      return updateData({
        slice: 'announcements',
        action,
        data: announcement,
        entityId: announcement.id,
        priority: 'NORMAL',
        optimisticCallback,
      });
    },
    [updateData]
  );

  /**
   * Real-Time Kalender Pendidikan Mutation
   */
  const syncCalendarEvent = useCallback(
    (action: SyncAction, event: CalendarEvent, optimisticCallback?: () => void) => {
      return updateData({
        slice: 'calendarEvents',
        action,
        data: event,
        entityId: event.id,
        priority: 'NORMAL',
        optimisticCallback,
      });
    },
    [updateData]
  );

  /**
   * Real-Time Berita Acara & Supervisi Mutation
   */
  const syncBeritaAcara = useCallback(
    (action: SyncAction, item: BeritaAcaraItem, optimisticCallback?: () => void) => {
      return updateData({
        slice: 'beritaAcaraList',
        action,
        data: item,
        entityId: item.id,
        priority: 'HIGH',
        optimisticCallback,
      });
    },
    [updateData]
  );

  const forceSyncNow = useCallback(async (): Promise<void> => {
    setIsSyncing(true);
    await networkAdaptiveEngine.drainQueue();
    setIsSyncing(false);
    setPendingCount(networkAdaptiveEngine.getPendingQueueCount());
    setLastSyncTime(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }));
  }, []);

  const setNetworkPreference = useCallback(
    (pref: 'auto' | 'high_speed' | 'balanced' | 'ultra_saver') => {
      networkAdaptiveEngine.setUserPreference(pref);
    },
    []
  );

  const syncStatus: SyncEngineStatus = {
    state: !networkStatus.isOnline
      ? 'offline'
      : isSyncing
      ? 'syncing'
      : pendingCount > 0
      ? 'queued'
      : 'synced',
    isOnline: networkStatus.isOnline,
    tier: networkStatus.tier,
    speedLabel: networkStatus.speedLabel,
    rttMs: networkStatus.rttMs,
    pendingCount,
    lastSyncTime,
    activeProvider,
    consecutiveFailures: 0,
    isDataSaverActive: networkAdaptiveEngine.getUserPreference() === 'ultra_saver' || networkStatus.saveData,
  };

  return {
    updateData,
    // Specialized real-time mutators
    syncStudent,
    syncTeacher,
    syncAssessment,
    syncClass,
    syncSubject,
    syncSchoolInfo,
    syncExamManagement,
    syncAnnouncement,
    syncCalendarEvent,
    syncBeritaAcara,
    // Status & controls
    forceSyncNow,
    setNetworkPreference,
    networkStatus,
    syncStatus,
    isOnline: networkStatus.isOnline,
    isSyncing,
    pendingCount,
    tier: networkStatus.tier,
    speedLabel: networkStatus.speedLabel,
    lastSyncTime,
  };
}

/**
 * Real-Time Table Binder Hook:
 * Automatically listens for changes on a specific data slice and updates
 * table records in real-time across tabs and devices without page reloads.
 */
export function useRealtimeTable<T extends { id?: string | number }>(
  slice: string,
  initialData: T[] = []
): T[] {
  const [data, setData] = useState<T[]>(initialData);

  useEffect(() => {
    setData(initialData);
  }, [initialData]);

  useEffect(() => {
    const handleEvent = (event: SyncEvent) => {
      if (event.payload.slice !== slice) return;

      const incoming = event.payload.data;
      if (Array.isArray(incoming)) {
        setData(incoming as T[]);
      } else if (incoming && typeof incoming === 'object') {
        const action = event.payload.action;
        const targetId = event.payload.entityId || (incoming as any).id;

        setData((prevList) => {
          if (action === 'DELETE') {
            return prevList.filter((item) => String(item.id) !== String(targetId));
          } else if (action === 'CREATE') {
            const exists = prevList.some((item) => String(item.id) === String(targetId));
            return exists
              ? prevList.map((item) => (String(item.id) === String(targetId) ? (incoming as T) : item))
              : [(incoming as T), ...prevList];
          } else {
            // UPDATE or PATCH
            const exists = prevList.some((item) => String(item.id) === String(targetId));
            return exists
              ? prevList.map((item) => (String(item.id) === String(targetId) ? { ...item, ...incoming } : item))
              : [...prevList, (incoming as T)];
          }
        });
      }
    };

    const unsubCross = crossTabSyncEngine.subscribe(handleEvent);
    const unsubCloud = cloudRealtimeSyncEngine.subscribe(handleEvent);

    return () => {
      unsubCross();
      unsubCloud();
    };
  }, [slice]);

  return data;
}
