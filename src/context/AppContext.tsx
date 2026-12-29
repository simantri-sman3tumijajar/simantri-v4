import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { AppState, SchoolInfo, Teacher, Assessment, Student, ClassItem, SubjectItem, TeacherFeedback, AppNotification, ArchivedState, BeritaAcaraItem, SupervisiCatatan, CalendarEvent, Announcement, AIStudioPromptItem, BKProfile, BKEmotionLog, BKReferral, BKCounselingLog, BKHabitLog, ExamTokenConfig, GradeExamToken, ExamSchedule, TeacherExamAssignment, StudentExamCredential, ExamManagementState, LitNumRecord, RaporPendidikanDoc, LitNumScheduleConfig, JadwalMengajarItem, JurnalMengajarRecord, AbsensiMapelDetailRecord } from '../types';
import { canEditDailyClassAttendance, canEditSubjectJournal } from '../utils/attendanceAccessHelper';
import { DEFAULT_CALENDAR_EVENTS } from '../data/defaultCalendarEvents';
import { DEFAULT_ANNOUNCEMENTS } from '../data/defaultAnnouncements';
import { DEFAULT_AISTUDIO_PROMPTS } from '../data/defaultAIStudioPrompts';
import {
  getViewFromPathname,
  getPathnameFromView,
  getModuleFromPathname,
  getPathnameFromModule,
  isPortalPath,
  isPublicAuthPath,
  isForcePortalAfterLogoutActive,
  markStaffLoggedOutForPortalLanding,
  PATH_TO_VIEW_MAP,
  AppModuleType,
} from '../utils/urlRouter';
import { smartNetworkAdapter, NetworkProfile, UserNetworkPreference } from '../utils/networkAdapter';
import { adaptiveSyncEngine, SyncEngineMetrics, StateSliceName } from '../utils/adaptiveSyncEngine';
import { crossTabSyncEngine } from '../lib/sync-engine/crossTabSync';
import { cloudRealtimeSyncEngine } from '../lib/sync-engine/cloudRealtimeSync';
import { networkAdaptiveEngine } from '../lib/sync-engine/networkAdaptiveEngine';
import {
  generateTxId,
  computeDeltaPatch,
  applyDeltaToSlice,
} from '../lib/sync-engine/conflictResolver';
import { clearStoreCollection } from '../utils/localRealtimeStore';
import { normalizeStateSubjects, normalizeTeacherSubjectList } from '../utils/subjectNormalization';
import { deduplicateAppState } from '../utils/deduplication';
import { buildUnifiedGradeUpsertState, UnifiedGradeUpsertEntry } from '../utils/unifiedGradeSync';
import { isClassMatch } from '../utils/classHelper';
import { createMasterStudentMatcher, detectGradeLevel } from '../utils/masterDataMatcher';
import { webrtcSession } from '../utils/webrtcManager';
import {
  cleanStateForLocalStorage,
  safeSetItem,
  safeGetItem,
  safeRemoveItem,
  saveStateToIndexedDB,
  getStateFromIndexedDB,
} from '../utils/safeStorage';
import { safeParseJsonResponse } from '../utils/safeJson';
import {
  normalizeTeacherRecord,
  isTeacherAccountActive,
  persistAuthenticatedSession,
  clearAuthenticatedSessionStorage,
  getCredentialFingerprint,
} from '../utils/teacherAuthNormalizer';
import { forceCleanCacheAndResync } from '../utils/cacheHygiene';
import {
  HydrationLifecycle,
  SyncUiStatus,
  RollingSnapshotMeta,
  getUnifiedStateFromIDB,
  saveUnifiedStateToIDB,
  validateSafeStateTransition,
  migrateLegacyStateTimestamps,
  isPopulatedAppState,
  countPopulatedGrades,
  getActiveOutboxProtection,
  mergeRemoteStateWithOutboxProtection,
  createRollingSnapshot,
  listRollingSnapshotsMeta,
  getRollingSnapshotById,
} from '../utils/unifiedPersistenceEngine';
import masterDb from '../data/permanentMasterDatabase.json';
import { getStudentCbtCredentials } from '../utils/cbtCredentialHelper';
import {
  getActivityDescription,
  resolveTeacherRealtimeActivity,
  getModuleDisplayName,
  formatTeacherLastActive,
  isTeacherTrulyOnline,
  TeacherPresenceRecord,
  PRESENCE_HEARTBEAT_INTERVAL_MS,
  PRESENCE_STALE_MS,
} from '../utils/teacherActivityHelper';
import {
  publishTeacherPresence,
  subscribeAllTeacherPresence,
  releaseTabLease,
} from '../utils/presenceManager';
export { getActivityDescription, resolveTeacherRealtimeActivity, getModuleDisplayName, formatTeacherLastActive, isTeacherTrulyOnline };

interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  message: string;
}

interface AppContextType {
  state: AppState;
  currentUser: Teacher | null;
  setCurrentUser: (user: Teacher | null) => void;
  currentView: string;
  setCurrentView: (view: string) => void;
  selectedAssessmentId: string | null;
  setSelectedAssessmentId: (id: string | null) => void;
  loading: boolean;
  isSyncing: boolean;
  isOnline: boolean;
  lastSyncTime: string | null;
  cloudSyncStatus: 'synced' | 'syncing' | 'offline';
  hydrationStatus: HydrationLifecycle;
  syncUiStatus: SyncUiStatus;
  pendingMutationCount: number;
  failedMutationCount: number;
  rollingSnapshots: RollingSnapshotMeta[];
  restoreRollingSnapshot: (snapshotId: string) => Promise<boolean>;
  forceCloudSync: () => Promise<void>;
  syncEngineMetrics: SyncEngineMetrics;
  setSyncDataSaverPreference: (pref: 'auto' | 'ultra_saver' | 'balanced' | 'full_speed') => void;
  toasts: ToastMessage[];
  showToast: (title: string, message: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
  removeToast: (id: string) => void;
  refreshState: (silent?: boolean, forceLocalReload?: boolean, forceCloudCheck?: boolean) => Promise<void>;
  updateSchoolInfo: (info: Partial<SchoolInfo>) => Promise<boolean>;
  saveTeacher: (teacher: Partial<Teacher>) => Promise<boolean>;
  saveTeachersBatch: (teachersBatch: Partial<Teacher>[]) => Promise<boolean>;
  deleteTeacher: (id: string, callback?: (success: boolean) => void) => Promise<boolean>;
  deleteTeachersBatch: (ids: string[], callback?: (success: boolean) => void) => Promise<boolean>;
  saveAssessment: (assessment: Assessment) => Promise<boolean>;
  saveAssessmentsBatch: (assessments: Assessment[]) => Promise<boolean>;
  deleteAssessment: (id: string, callback?: (success: boolean) => void) => Promise<boolean>;
  deleteAssessmentsBatch: (ids: string[], callback?: (success: boolean) => void) => Promise<boolean>;
  deleteSubmission: (assessmentId: string, submissionKey: string, callback?: (success: boolean) => void) => Promise<boolean>;
  saveStudent: (student: Student) => Promise<boolean>;
  saveStudentsBatch: (students: Student[]) => Promise<boolean>;
  deleteStudent: (id: string, callback?: (success: boolean) => void) => Promise<boolean>;
  deleteStudentsBatch: (ids: string[], callback?: (success: boolean) => void) => Promise<boolean>;
  saveClass: (cls: ClassItem) => Promise<boolean>;
  deleteClass: (id: string, callback?: (success: boolean) => void) => Promise<boolean>;
  saveSubject: (sbj: SubjectItem) => Promise<boolean>;
  saveSubjectsBatch: (subjects: SubjectItem[]) => Promise<boolean>;
  replaceSubjectsAll: (subjects: SubjectItem[]) => Promise<boolean>;
  importSubjectsComplete: (
    subjects: SubjectItem[],
    mode: 'replace' | 'merge',
    autoRegisterTeachers?: boolean,
    autoRegisterClasses?: boolean,
    newTeachers?: string[],
    newClasses?: string[]
  ) => Promise<boolean>;
  deleteSubject: (id: string, callback?: (success: boolean) => void) => Promise<boolean>;
  deleteSubjectsBatch: (ids: string[], callback?: (success: boolean) => void) => Promise<boolean>;
  saveFeedback: (feedback: TeacherFeedback) => Promise<boolean>;
  updateFeedbackStatus: (id: string, status: 'Baru' | 'Ditinjau' | 'Ditindaklanjuti', adminNote?: string) => Promise<boolean>;
  deleteFeedback: (id: string, callback?: (success: boolean) => void) => Promise<boolean>;
  clearAllFeedbacks: () => Promise<boolean>;
  addNotification: (notif: Omit<AppNotification, "id" | "createdAt" | "read"> & { id?: string }) => Promise<boolean>;
  markNotificationAsRead: (id: string) => Promise<boolean>;
  markAllNotificationsAsRead: (userId: string, role?: string) => Promise<boolean>;
  deleteNotification: (id: string) => Promise<boolean>;
  clearAllNotifications: () => Promise<boolean>;
  toggleFeedbackBestTestimonial: (id: string) => Promise<boolean>;
  saveBeritaAcara: (item: BeritaAcaraItem) => Promise<boolean>;
  deleteBeritaAcara: (id: string, callback?: (success: boolean) => void) => Promise<boolean>;
  deleteBeritaAcaraBatch: (ids: string[], callback?: (success: boolean) => void) => Promise<boolean>;
  verifyBeritaAcaraKepsek: (id: string, verified: boolean, catatan?: string) => Promise<boolean>;
  saveSupervisiCatatan: (item: SupervisiCatatan) => Promise<boolean>;
  deleteSupervisiCatatan: (id: string) => Promise<boolean>;
  saveCalendarEvent: (event: CalendarEvent) => Promise<boolean>;
  deleteCalendarEvent: (id: string, callback?: (success: boolean) => void) => Promise<boolean>;
  toggleCalendarEventComplete: (id: string) => Promise<boolean>;
  saveCalendarEventsBatch: (events: CalendarEvent[]) => Promise<boolean>;
  saveAnnouncement: (announcement: Announcement) => Promise<boolean>;
  deleteAnnouncement: (id: string, callback?: (success: boolean) => void) => Promise<boolean>;
  toggleAnnouncementPin: (id: string) => Promise<boolean>;
  toggleAnnouncementActive: (id: string) => Promise<boolean>;
  saveAIStudioPrompt: (prompt: AIStudioPromptItem) => Promise<boolean>;
  deleteAIStudioPrompt: (id: string) => Promise<boolean>;
  resetAIStudioPromptsToDefault: () => Promise<boolean>;
  resetAllData: () => Promise<boolean>;
  resetCorrectionData: () => Promise<boolean>;
  cleanSystemGarbage: () => Promise<boolean>;
  toggleTeacherOnlineStatus: (teacherId: string) => Promise<'online' | 'offline'>;
  setTeachersStatusBatch: (teacherIds: string[], targetStatus: 'online' | 'offline') => Promise<boolean>;
  exportBackupJSON: () => void;
  importBackupJSON: (jsonStr: string) => Promise<boolean>;
  createManualArchive: () => Promise<boolean>;
  deleteArchive: (id: string) => Promise<boolean>;
  saveBKProfile: (profile: BKProfile) => Promise<boolean>;
  deleteBKProfile: (id: string, callback?: (success: boolean) => void) => Promise<boolean>;
  saveBKEmotionLog: (log: BKEmotionLog) => Promise<boolean>;
  deleteBKEmotionLog: (id: string, callback?: (success: boolean) => void) => Promise<boolean>;
  saveBKReferral: (referral: BKReferral) => Promise<boolean>;
  deleteBKReferral: (id: string, callback?: (success: boolean) => void) => Promise<boolean>;
  saveBKCounselingLog: (counseling: BKCounselingLog) => Promise<boolean>;
  deleteBKCounselingLog: (id: string, callback?: (success: boolean) => void) => Promise<boolean>;
  saveBKHabitLog: (habit: BKHabitLog) => Promise<boolean>;
  deleteBKHabitLog: (id: string, callback?: (success: boolean) => void) => Promise<boolean>;
  resetAllBKData: () => Promise<boolean>;
  updateExamTokenConfig: (tokenStr?: string, isEnabled?: boolean) => Promise<boolean>;
  updateGradeExamToken: (
    jenjang: 'X' | 'XI' | 'XII',
    newToken?: string,
    extra?: { activeExamId?: string; mapelAktif?: string; activeSession?: string | number; isActive?: boolean }
  ) => Promise<boolean>;
  generateAllGradeTokens: () => Promise<boolean>;
  generateStudentExamCredentials: (options?: { classFilter?: string; forceResetAll?: boolean; autoLock?: boolean }) => Promise<boolean>;
  resetSingleStudentExamCredential: (studentId: string) => Promise<string>;
  lockStudentExamCredentials: (classFilter?: string) => Promise<boolean>;
  unlockStudentExamCredentials: (classFilter?: string) => Promise<boolean>;
  updateSingleStudentCredential: (
    studentId: string,
    newUsername: string,
    newPassword: string,
    lockAfterUpdate?: boolean
  ) => Promise<boolean>;
  saveExamSchedule: (schedule: ExamSchedule) => Promise<boolean>;
  deleteExamSchedule: (id: string) => Promise<boolean>;
  saveTeacherExamAssignment: (assignment: TeacherExamAssignment) => Promise<boolean>;
  deleteTeacherExamAssignment: (id: string) => Promise<boolean>;
  updateStudentExamSessionStatus: (
    studentId: string,
    status: 'Belum Login' | 'Sedang Mengerjakan' | 'Selesai' | 'Sesi Terkunci',
    examTitle?: string,
    score?: number
  ) => Promise<boolean>;
  resetStudentLoginSession: (studentId: string) => Promise<boolean>;
  setActiveExamSession: (
    activeType: 'SEMUA' | 'ASTS' | 'ASAS' | 'DSMART' | 'Olimpiade' | 'SIMULASI',
    activeName?: string,
    activeNote?: string
  ) => Promise<boolean>;
  toggleDisabledExamType: (type: string) => Promise<boolean>;
  toggleAllExamsDisabled: (disabled: boolean) => Promise<boolean>;
  updateExamManagementState: (
    updater:
      | import('../types').ExamManagementState
      | ((prev: import('../types').ExamManagementState) => import('../types').ExamManagementState)
  ) => Promise<boolean>;
  saveLitNumRecordsBatch: (records: LitNumRecord[]) => Promise<boolean>;
  deleteLitNumRecord: (id: string) => Promise<boolean>;
  saveRaporPendidikanDoc: (doc: RaporPendidikanDoc) => Promise<boolean>;
  deleteRaporPendidikanDoc: (id: string) => Promise<boolean>;
  saveLitNumScheduleConfig: (config: LitNumScheduleConfig) => Promise<boolean>;
  saveDailyAttendance: (attendance: import('../types').DailyClassAttendance) => Promise<boolean>;
  deleteDailyAttendance: (id: string) => Promise<boolean>;
  saveDailyAttendanceBatch: (attendances: import('../types').DailyClassAttendance[]) => Promise<boolean>;
  clearAllDailyAttendances: () => Promise<boolean>;
  saveJadwalMengajar: (item: JadwalMengajarItem) => Promise<boolean>;
  saveJadwalMengajarBatch: (items: JadwalMengajarItem[]) => Promise<boolean>;
  deleteJadwalMengajar: (id: string) => Promise<boolean>;
  saveJurnalWithAbsensiMapel: (params: {
    jurnal: JurnalMengajarRecord;
    details: AbsensiMapelDetailRecord[];
    silent?: boolean;
  }) => Promise<boolean>;
  deleteJurnalMengajar: (jurnalId: string) => Promise<boolean>;
  saveGradeRecapSheet: (sheet: import('../types').SubjectGradeRecapSheet, silent?: boolean) => Promise<boolean>;
  upsertUnifiedExamGradesBatch: (params: {
    assessmentId?: string;
    subjectName: string;
    examKind: Assessment['jenis'];
    metodeUjian: import('../types').ExamMethodType;
    entries: UnifiedGradeUpsertEntry[];
    updatedAssessmentFields?: Partial<Assessment>;
    silent?: boolean;
  }) => Promise<boolean>;
  deleteGradeRecapSheet: (id: string) => Promise<boolean>;
  deleteMultipleGradeRecapSheets: (ids: string[]) => Promise<boolean>;
  lockGradeRecapSheetFinal: (sheetId: string, note?: string) => Promise<boolean>;
  unlockGradeRecapSheetAdmin: (sheetId: string) => Promise<boolean>;
  saveHistoricalLegerRecord: (record: import('../types').HistoricalLegerImportRecord) => Promise<boolean>;
  deleteHistoricalLegerRecord: (id: string) => Promise<boolean>;
  selectedModule: AppModuleType;
  setSelectedModule: (module: AppModuleType) => void;
  activeExamTab: 'token' | 'credentials' | 'assignments' | 'schedules' | 'cards';
  setActiveExamTab: (tab: 'token' | 'credentials' | 'assignments' | 'schedules' | 'cards') => void;
  activeLitNumTab: 'dashboard' | 'analytics' | 'bank_soal' | 'upload_rapor' | 'upload_googleform' | 'rekap';
  setActiveLitNumTab: (tab: 'dashboard' | 'analytics' | 'bank_soal' | 'upload_rapor' | 'upload_googleform' | 'rekap') => void;
  activeSupervisiTab: 'ringkasan-eksekutif' | 'presensi-monitoring' | 'berita-acara' | 'guru-matrix' | 'asesmen-guru' | 'rekap-nilai' | 'bukti-otentik' | 'rapor-pendidikan' | 'bk-monitoring' | 'catatan';
  setActiveSupervisiTab: (tab: 'ringkasan-eksekutif' | 'presensi-monitoring' | 'berita-acara' | 'guru-matrix' | 'asesmen-guru' | 'rekap-nilai' | 'bukti-otentik' | 'rapor-pendidikan' | 'bk-monitoring' | 'catatan') => void;
  handleSaveDraftReview: (item: { id: string; examType: 'CBT_REGULER' | 'CBT_LITNUM'; reviewNotes: string; assessmentId?: string }) => Promise<boolean>;
  handleFinalizeExamScores: (items: Array<{ id: string; examType: 'CBT_REGULER' | 'CBT_LITNUM'; assessmentId?: string }>, reviewerName: string, reviewerRole: 'admin' | 'operator' | 'proktor') => Promise<boolean>;
  networkProfile: NetworkProfile;
  setNetworkPreference: (pref: UserNetworkPreference) => void;
  simulateTeacherSession: (
    teacherId: string,
    action: 'login' | 'login-sumatif' | 'switch_module' | 'switch-module' | 'logout',
    module?: string,
    customActivity?: string
  ) => Promise<void>;
}

const AppContext = createContext<AppContextType | null>(null);

const defaultFallbackState: AppState = {
  version: Number((masterDb as any).version) || 1,
  lastUpdated: (masterDb as any).lastUpdated || new Date().toISOString(),
  schoolInfo: {
    provinsiText: 'PEMERINTAH PROVINSI LAMPUNG',
    dinasText: 'DINAS PENDIDIKAN DAN KEBUDAYAAN',
    namaSekolah: 'SMA NEGERI 3 TUMIJAJAR',
    npsn: '69955116',
    nss: '30.1.1812.02.021',
    akreditasi: 'B',
    alamat: 'Tiyuh Makarti Suku 3, Kec. Tumijajar, Kab. Tulang Bawang Barat, Lampung Kode Pos 34794',
    email: 'smantitumijajar@gmail.com',
    website: 'https://sman3tumijajar.sch.id',
    kepalaSekolah: 'Erlita Yuani Putri, M.Pd.',
    nipKepalaSekolah: '19850202 200804 2 003',
    tandaTanganKepsekUrl: '/assets/aistudio/TTD_Kepsek_35dbe690.png',
    tahunAjaranAktif: '2026/2027',
    semesterAktif: 'Ganjil',
    kktpDefault: 75,
    logoProvinsiUrl: 'https://iili.io/onSxUHF.png',
    logoSekolahUrl: 'https://iili.io/onSzezG.png',
    logoSekolahScale: 100,
    studentPortalLocked: true,
    studentPortalHidden: false,
    studentPortalLockPreset: 'di_luar_jadwal',
    studentPortalLockTitle: 'Akses Ujian CBT Belum Dibuka (Di Luar Jadwal Sesi)',
    studentPortalLockReason: 'Ruang ujian hanya dibuka sesuai jadwal mata pelajaran dan sesi yang berlangsung.',
    studentPortalNextSessionInfo: '',
    litnumVisibilityMode: 'auto',
    litnumModuleSettings: {
      isHidden: false,
      isLocked: false,
      maintenanceNotice: 'Modul Asesmen LitNum sedang dalam penyesuaian jadwal atau pemeliharaan berkala oleh Koordinator LitNum.',
      visibilityMode: 'auto',
    },
    formatifLocked: true,
    formatifLockReason: 'Modul Tugas Formatif saat ini sedang dalam proses pengembangan & penyempurnaan via prompt oleh Administrator. Modul akan dibuka setelah seluruh sistem tugas formatif siap digunakan.',
    studentFeatures: {
      cbtExamLogin: false,
      verificationQR: true,
      aiLearningTutor: true,
      raportDigitalPreview: true,
      remedialAutoTrigger: true,
    },
    globalProctorMode: false,
    cbtSupervisorConfig: {
      globalSupervisorActive: false,
      allowUnlock: true,
      allowAttendance: true,
      allowBeritaAcara: true,
      allowTimeCompensation: true,
      allowForceSubmit: true,
      allowResetSession: true,
      requireProctorPinForUnlock: true,
    },
    ...((masterDb as any).schoolInfo || {}),
  },
  teachers: (Array.isArray((masterDb as any).teachers) && (masterDb as any).teachers.length > 0)
    ? ((masterDb as any).teachers as Teacher[])
    : [
        {
          id: 'tch-admin',
          username: 'adiel',
          password: 'adiel123',
          nama: 'ADIEL ZOVIE CHRISTYAN, M.Pd (Administrator)',
          nip: '19800315 200501 1 004',
          mataPelajaran: ['PENDIDIKAN AGAMA KRISTEN', 'SENI MUSIK', 'PENDIDIKAN ANTI KORUPSI'],
          role: 'admin',
          status: 'offline',
          fotoUrl: '',
        },
      ],
  classes: ((masterDb as any).classes || []) as ClassItem[],
  subjects: ((masterDb as any).subjects || []) as SubjectItem[],
  students: ((masterDb as any).students || []) as Student[],
  assessments: ((masterDb as any).assessments || []) as Assessment[],
  calendarEvents: ((masterDb as any).calendarEvents || DEFAULT_CALENDAR_EVENTS) as CalendarEvent[],
  announcements: ((masterDb as any).announcements || DEFAULT_ANNOUNCEMENTS) as Announcement[],
  aiStudioPrompts: ((masterDb as any).aiStudioPrompts || DEFAULT_AISTUDIO_PROMPTS) as AIStudioPromptItem[],
  bkProfiles: ((masterDb as any).bkProfiles || []) as BKProfile[],
  bkEmotionLogs: ((masterDb as any).bkEmotionLogs || []) as BKEmotionLog[],
  bkReferrals: ((masterDb as any).bkReferrals || []) as BKReferral[],
  bkCounselingLogs: ((masterDb as any).bkCounselingLogs || []) as BKCounselingLog[],
  bkHabitLogs: ((masterDb as any).bkHabitLogs || []) as BKHabitLog[],
  examManagement: ((masterDb as any).examManagement || {
    tokenConfig: {
      activeToken: 'SMAN3-9X2K',
      date: new Date().toISOString().split('T')[0],
      isEnabled: true,
      generatedAt: new Date().toISOString(),
      history: [],
    },
    schedules: [],
    teacherAssignments: [],
    studentCredentials: [],
    activeExamType: 'SEMUA',
    activeExamName: 'Semua Jenis Ujian CBT',
    activeExamNote: 'Mode fleksibel: Guru mapel dapat menggarap ASTS, ASAS, Simulasi DSMART, maupun Seleksi OSN / Olimpiade.',
  }) as ExamManagementState,
  litnumScheduleConfig: ((masterDb as any).litnumScheduleConfig || {
    isEnabled: true,
    scheduleMode: 'otomatis_resmi',
    activeDaysLiterasi: [2],
    activeDaysNumerasi: [3],
    jamMulai: '07:30',
    jamSelesai: '12:00',
    activeDomain: 'otomatis_hari',
    pesanPengumuman: 'Jadwal Resmi Pengerjaan Literasi & Numerasi SMAN 3 Tumijajar aktif setiap Selasa & Rabu.',
  }) as LitNumScheduleConfig,
  litnumRecords: ((masterDb as any).litnumRecords || []) as LitNumRecord[],
  raportPendidikanDocs: ((masterDb as any).raportPendidikanDocs || []) as RaporPendidikanDoc[],
  supervisiCatatanList: ((masterDb as any).supervisiCatatanList || []) as SupervisiCatatan[],
  dailyAttendances: [],
  jadwalMengajar: ((masterDb as any).jadwalMengajar || []) as JadwalMengajarItem[],
  jurnalMengajar: ((masterDb as any).jurnalMengajar || []) as JurnalMengajarRecord[],
  absensiMapelDetails: ((masterDb as any).absensiMapelDetails || []) as AbsensiMapelDetailRecord[],
  deletedIds: ((masterDb as any).deletedIds || []) as string[],
};

const isDummyRecord = (id?: string) => {
  if (!id) return false;
  const s = String(id).toLowerCase();
  return (
    s === 'test-1' ||
    s.startsWith('dummy-legacy-') ||
    s.startsWith('sample-legacy-') ||
    s.startsWith('bk-demo-') ||
    s.startsWith('bk-seed-') ||
    (s.startsWith('bk-prof-') && s.length <= 15) ||
    (s.startsWith('bk-emo-') && s.length <= 12) ||
    (s.startsWith('bk-ref-') && s.length <= 12) ||
    (s.startsWith('bk-cs-') && s.length <= 12)
  );
};

const getCachedTeacherPhotos = (): Record<string, string> => {
  if (typeof window === 'undefined') return {};
  try {
    const raw = safeGetItem('smantri_teacher_photos_cache');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (e) {}
  return {};
};

const setCachedTeacherPhoto = (teacherId: string, fotoUrl: string) => {
  if (!teacherId || typeof window === 'undefined') return;
  try {
    const photos = getCachedTeacherPhotos();
    if (fotoUrl) {
      photos[teacherId] = fotoUrl;
    } else {
      delete photos[teacherId];
    }
    safeSetItem('smantri_teacher_photos_cache', JSON.stringify(photos));
  } catch (e) {}
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<AppState>(() => {
    const baseState = normalizeStateSubjects(defaultFallbackState);
    if (typeof window !== 'undefined') {
      safeRemoveItem('smantri_pending_sync');
      const rawCached = safeGetItem('smantri_cloud_state') || safeGetItem('smantri_app_state');
      if (rawCached) {
        try {
          const parsed = JSON.parse(rawCached);
          if (parsed && typeof parsed === 'object') {
            const baseVer = Number(baseState.version) || 1;
            const cachedVer = Number(parsed.version) || 0;
            const baseTime = baseState.lastUpdated ? new Date(baseState.lastUpdated).getTime() : 0;
            const cachedTime = parsed.lastUpdated ? new Date(parsed.lastUpdated).getTime() : 0;
            if (cachedVer >= baseVer || cachedTime >= baseTime) {
              const delSet = new Set<string>([
                ...(baseState.deletedIds || []),
                ...(Array.isArray(parsed.deletedIds) ? parsed.deletedIds : []),
              ]);
              const cachedPhotos = getCachedTeacherPhotos();
              const hydrated: AppState = {
                ...baseState,
                ...parsed,
                deletedIds: Array.from(delSet),
                students: (Array.isArray(parsed.students) ? parsed.students : baseState.students).filter((s: any) => s && !delSet.has(s.id) && !isDummyRecord(s?.id)),
                classes: (Array.isArray(parsed.classes) ? parsed.classes : baseState.classes).filter((c: any) => c && !delSet.has(c.id) && !isDummyRecord(c?.id)),
                subjects: (Array.isArray(parsed.subjects) ? parsed.subjects : baseState.subjects).filter((sbj: any) => sbj && !delSet.has(sbj.id) && !isDummyRecord(sbj?.id)),
                assessments: (Array.isArray(parsed.assessments) ? parsed.assessments : baseState.assessments).filter((a: any) => a && !delSet.has(a.id) && !isDummyRecord(a?.id)),
                teachers: (Array.isArray(parsed.teachers) ? parsed.teachers : baseState.teachers)
                  .filter((t: any) => t && (!delSet.has(t.id) || t.id === 'tch-admin' || t.id === 'tch-operator' || t.id === 'tch-kepala-sekolah') && !isDummyRecord(t?.id))
                  .map((t: any) => (!t.fotoUrl && cachedPhotos[t.id] ? { ...t, fotoUrl: cachedPhotos[t.id] } : t)),
              };
              return normalizeStateSubjects(deduplicateAppState(hydrated));
            }
          }
        } catch (e) {}
      }
    }
    return baseState;
  });

  const stateRef = useRef<AppState>(state);
  stateRef.current = state;

  const [hydrationStatus, setHydrationStatus] = useState<HydrationLifecycle>({
    isHydrating: true,
    isHydrated: false,
    hasLoadedFromLocal: false,
    hasSyncedWithCloud: false,
  });
  const hydrationStatusRef = useRef<HydrationLifecycle>(hydrationStatus);
  hydrationStatusRef.current = hydrationStatus;

  const [pendingMutationCount, setPendingMutationCount] = useState<number>(() =>
    networkAdaptiveEngine.getPendingQueueCount()
  );
  const [failedMutationCount, setFailedMutationCount] = useState<number>(() =>
    networkAdaptiveEngine.getFailedQueueCount()
  );
  const [rollingSnapshots, setRollingSnapshots] = useState<RollingSnapshotMeta[]>([]);

  // Subscribe to NetworkAdaptiveEngine queue counters so Header UI reflects real-time Outbox counts
  useEffect(() => {
    const syncCounts = () => {
      setPendingMutationCount(networkAdaptiveEngine.getPendingQueueCount());
      setFailedMutationCount(networkAdaptiveEngine.getFailedQueueCount());
    };
    syncCounts();
    const unsub = networkAdaptiveEngine.subscribe(() => {
      syncCounts();
    });
    return unsub;
  }, []);

  // Hydrate asynchronously from Unified IndexedDB (Single Source of Truth) BEFORE enabling auto-saves or cloud pulls
  useEffect(() => {
    let active = true;
    const hydrateFromLocalIDB = async () => {
      try {
        const [unifiedState, legacyIdbState] = await Promise.all([
          getUnifiedStateFromIDB(),
          getStateFromIndexedDB(),
        ]);

        if (!active) return;

        // Pick richest/newest state between Unified IDB and Legacy IDB
        let idbState: AppState | null = null;
        if (unifiedState && legacyIdbState) {
          const uVer = Number(unifiedState.version) || 0;
          const lVer = Number(legacyIdbState.version) || 0;
          const uTime = unifiedState.lastUpdated ? Date.parse(unifiedState.lastUpdated) || 0 : 0;
          const lTime = legacyIdbState.lastUpdated ? Date.parse(legacyIdbState.lastUpdated) || 0 : 0;
          idbState =
            uVer > lVer || (uVer === lVer && uTime >= lTime) ? unifiedState : legacyIdbState;
        } else {
          idbState = unifiedState || legacyIdbState;
        }

        if (idbState && typeof idbState === 'object') {
          const cur = stateRef.current;
          const curVer = Number(cur?.version) || 0;
          const idbVer = Number(idbState.version) || 0;
          const curGrades = countPopulatedGrades(cur);
          const idbGrades = countPopulatedGrades(idbState);
          const idbPopulated = isPopulatedAppState(idbState);
          const curPopulated = isPopulatedAppState(cur);
          const curTime = cur?.lastUpdated ? Date.parse(cur.lastUpdated) || 0 : 0;
          const idbTime = idbState.lastUpdated ? Date.parse(idbState.lastUpdated) || 0 : 0;

          const shouldAdoptIDB =
            idbVer >= curVer ||
            idbTime >= curTime ||
            idbGrades > curGrades ||
            (idbPopulated && !curPopulated);

          if (shouldAdoptIDB) {
            const migrated = migrateLegacyStateTimestamps(idbState);
            const delSet = new Set<string>([
              ...(cur?.deletedIds || []),
              ...(Array.isArray(migrated.deletedIds) ? migrated.deletedIds : []),
            ]);
            const cachedPhotos = getCachedTeacherPhotos();
            if (Array.isArray(migrated.students)) {
              migrated.students = migrated.students.filter((s: any) => s && !delSet.has(s.id) && !isDummyRecord(s?.id));
            }
            if (Array.isArray(migrated.classes)) {
              migrated.classes = migrated.classes.filter((c: any) => c && !delSet.has(c.id) && !isDummyRecord(c?.id));
            }
            if (Array.isArray(migrated.subjects)) {
              migrated.subjects = migrated.subjects.filter((sbj: any) => sbj && !delSet.has(sbj.id) && !isDummyRecord(sbj?.id));
            }
            if (Array.isArray(migrated.assessments)) {
              migrated.assessments = migrated.assessments.filter((a: any) => a && !delSet.has(a.id) && !isDummyRecord(a?.id));
            }
            if (Array.isArray(migrated.teachers)) {
              migrated.teachers = migrated.teachers
                .filter((t: any) => t && !delSet.has(t.id) && !isDummyRecord(t?.id))
                .map((t: any) => (!t.fotoUrl && cachedPhotos[t.id] ? { ...t, fotoUrl: cachedPhotos[t.id] } : t));
            }
            if (Array.isArray(migrated.bkProfiles)) {
              migrated.bkProfiles = migrated.bkProfiles.filter((p: any) => p && !delSet.has(p.id) && !isDummyRecord(p?.id));
            }
            if (Array.isArray(migrated.bkEmotionLogs)) {
              migrated.bkEmotionLogs = migrated.bkEmotionLogs.filter((e: any) => e && !delSet.has(e.id) && !isDummyRecord(e?.id));
            }
            if (Array.isArray(migrated.bkReferrals)) {
              migrated.bkReferrals = migrated.bkReferrals.filter((r: any) => r && !delSet.has(r.id) && !isDummyRecord(r?.id));
            }
            if (Array.isArray(migrated.bkCounselingLogs)) {
              migrated.bkCounselingLogs = migrated.bkCounselingLogs.filter((c: any) => c && !delSet.has(c.id) && !isDummyRecord(c?.id));
            }
            if (Array.isArray(migrated.bkHabitLogs)) {
              migrated.bkHabitLogs = migrated.bkHabitLogs.filter((h: any) => h && !delSet.has(h.id) && !isDummyRecord(h?.id));
            }
            migrated.deletedIds = Array.from(delSet);
            const cleanHydrated = normalizeStateSubjects(deduplicateAppState(migrated));
            stateRef.current = cleanHydrated;
            setState(cleanHydrated);
            safeSetItem('smantri_cloud_state', JSON.stringify(cleanStateForLocalStorage(cleanHydrated)));
            await saveUnifiedStateToIDB(cleanHydrated);
            await createRollingSnapshot(cleanHydrated, 'boot_hydration', { minIntervalMs: 0 });
          }
        } else if (stateRef.current && isPopulatedAppState(stateRef.current)) {
          await saveUnifiedStateToIDB(stateRef.current);
        }

        const snaps = await listRollingSnapshotsMeta();
        if (active) setRollingSnapshots(snaps);
      } catch (err) {
        console.warn('[HydrationGuard] Local IDB hydration error:', err);
      } finally {
        if (active) {
          const nextHydration: HydrationLifecycle = {
            isHydrating: false,
            isHydrated: true,
            hasLoadedFromLocal: true,
            hasSyncedWithCloud: hasHydratedFromCloudRef.current,
          };
          hydrationStatusRef.current = nextHydration;
          setHydrationStatus(nextHydration);
          setLoading(false);
        }
      }
    };

    hydrateFromLocalIDB();
    return () => {
      active = false;
    };
  }, []);

  const [currentUser, setCurrentUserState] = useState<Teacher | null>(() => {
    if (typeof window !== 'undefined') {
      const savedUserId = sessionStorage.getItem('smantri_user_id') || localStorage.getItem('smantri_user_id');
      const profileStr =
        localStorage.getItem('smantri_active_user_profile') ||
        localStorage.getItem('smantri_user_profile') ||
        sessionStorage.getItem('smantri_user_profile');
      if (savedUserId && profileStr) {
        try {
          const parsed = JSON.parse(profileStr);
          if (parsed && (parsed.id === savedUserId || parsed.username)) {
            const cachedPhotos = getCachedTeacherPhotos();
            if (!parsed.fotoUrl && cachedPhotos[parsed.id]) {
              parsed.fotoUrl = cachedPhotos[parsed.id];
            }
            return parsed;
          }
        } catch (e) {}
      }
    }
    return null;
  });
  
  // Restore view from URL pathname for professional sub-paths and refresh resilience
  const [currentView, setCurrentViewRaw] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const clean = window.location.pathname.replace(/\/$/, '') || '/';
      const hasStaffSession = Boolean(
        sessionStorage.getItem('smantri_user_id') || safeGetItem('smantri_user_id')
      );
      if (
        !hasStaffSession ||
        isForcePortalAfterLogoutActive() ||
        isPortalPath(clean) ||
        isPublicAuthPath(clean)
      ) {
        return 'dashboard';
      }
      return getViewFromPathname(window.location.pathname);
    }
    return 'dashboard';
  });
  
  const [selectedAssessmentId, setSelectedAssessmentIdState] = useState<string | null>(() => {
    return safeGetItem('smantri_last_assessment_id') || null;
  });

  const [selectedModule, setSelectedModuleState] = useState<AppModuleType>(() => {
    if (typeof window !== 'undefined') {
      const clean = window.location.pathname.replace(/\/$/, '') || '/';
      const hasStaffSession = Boolean(
        sessionStorage.getItem('smantri_user_id') || safeGetItem('smantri_user_id')
      );
      if (
        !hasStaffSession ||
        isForcePortalAfterLogoutActive() ||
        isPortalPath(clean) ||
        isPublicAuthPath(clean)
      ) {
        return 'portal';
      }
      const modFromPath = getModuleFromPathname(clean);
      if (modFromPath && modFromPath !== 'portal') {
        return modFromPath;
      }
      const saved = safeGetItem('smantri_selected_module');
      if (saved && ['supervisi', 'sumatif', 'rekap-nilai', 'tugas', 'portal', 'manajemen-data', 'bk-hebat', 'manajemen-ujian', 'litnum', 'kesiswaan', 'pengawas', 'masukan-saran'].includes(saved)) {
        return saved as AppModuleType;
      }
    }
    return 'portal';
  });

  const setSelectedModuleRef = useRef<(module: AppModuleType) => void>(() => {});
  const setSelectedModule = useCallback((module: AppModuleType) => {
    setSelectedModuleRef.current(module);
  }, []);

  const [activeExamTab, setActiveExamTab] = useState<'token' | 'credentials' | 'assignments' | 'schedules' | 'cards'>('token');
  const [activeLitNumTab, setActiveLitNumTab] = useState<'dashboard' | 'analytics' | 'bank_soal' | 'upload_rapor' | 'upload_googleform' | 'rekap'>('dashboard');
  const [activeSupervisiTab, setActiveSupervisiTab] = useState<'ringkasan-eksekutif' | 'presensi-monitoring' | 'berita-acara' | 'guru-matrix' | 'asesmen-guru' | 'rekap-nilai' | 'bukti-otentik' | 'rapor-pendidikan' | 'bk-monitoring' | 'catatan'>(() => {
    if (typeof window !== 'undefined') {
      const v = getViewFromPathname(window.location.pathname);
      if (v === 'supervisi-presensi') return 'presensi-monitoring';
      if (v === 'supervisi-berita-acara') return 'berita-acara';
      if (v === 'supervisi-guru') return 'guru-matrix';
      if (v === 'supervisi-asesmen') return 'asesmen-guru';
      if (v === 'supervisi-nilai') return 'rekap-nilai';
      if (v === 'supervisi-bukti') return 'bukti-otentik';
      if (v === 'supervisi-rapor') return 'rapor-pendidikan';
      if (v === 'supervisi-bk') return 'bk-monitoring';
      if (v === 'supervisi-catatan') return 'catatan';
    }
    return 'ringkasan-eksekutif';
  });

  const [loading, setLoading] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.navigator.onLine : true
  );
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(() => {
    return safeGetItem('smantri_last_synced_time') || new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Smart Adaptive Network & Bandwidth Profile State
  const [networkProfile, setNetworkProfile] = useState<NetworkProfile>(() => smartNetworkAdapter.getProfile());
  const [syncEngineMetrics, setSyncEngineMetrics] = useState<SyncEngineMetrics>(() => adaptiveSyncEngine.getMetrics());

  useEffect(() => {
    const unsub = adaptiveSyncEngine.subscribe((m) => {
      setSyncEngineMetrics(m);
      if (m.lastSyncTime) setLastSyncTime(m.lastSyncTime);
    });
    return unsub;
  }, []);

  const setNetworkPreference = useCallback((pref: UserNetworkPreference) => {
    smartNetworkAdapter.setPreference(pref);
    setNetworkProfile(smartNetworkAdapter.getProfile());
  }, []);

  const setSyncDataSaverPreference = useCallback((pref: 'auto' | 'ultra_saver' | 'balanced' | 'full_speed') => {
    adaptiveSyncEngine.setUserPreference(pref);
    networkAdaptiveEngine.setUserPreference(pref === 'full_speed' ? 'high_speed' : pref);
    setSyncEngineMetrics(adaptiveSyncEngine.getMetrics());
  }, []);

  // Listen for browser Back / Forward buttons (popstate)
  useEffect(() => {
    const handlePopState = () => {
      const path = window.location.pathname;
      const mod = getModuleFromPathname(path);
      setSelectedModuleState(mod);
      safeSetItem('smantri_selected_module', mod);

      const viewFromPath = getViewFromPathname(path);
      setCurrentViewRaw(viewFromPath);
      safeSetItem('smantri_last_view', viewFromPath);

      if (mod === 'supervisi') {
        if (viewFromPath === 'supervisi-dashboard') setActiveSupervisiTab('ringkasan-eksekutif');
        else if (viewFromPath === 'supervisi-presensi') setActiveSupervisiTab('presensi-monitoring');
        else if (viewFromPath === 'supervisi-berita-acara') setActiveSupervisiTab('berita-acara');
        else if (viewFromPath === 'supervisi-guru') setActiveSupervisiTab('guru-matrix');
        else if (viewFromPath === 'supervisi-asesmen') setActiveSupervisiTab('asesmen-guru');
        else if (viewFromPath === 'supervisi-nilai') setActiveSupervisiTab('rekap-nilai');
        else if (viewFromPath === 'supervisi-bukti') setActiveSupervisiTab('bukti-otentik');
        else if (viewFromPath === 'supervisi-rapor') setActiveSupervisiTab('rapor-pendidikan');
        else if (viewFromPath === 'supervisi-bk') setActiveSupervisiTab('bk-monitoring');
        else if (viewFromPath === 'supervisi-catatan') setActiveSupervisiTab('catatan');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Cross-tab broadcast channel & Real-Time Presence Map
  const syncChannelRef = useRef<BroadcastChannel | null>(null);
  const isSyncingRef = useRef(false);
  const syncDebounceTimerRef = useRef<any>(null);
  const lastSyncHashRef = useRef<string>('');
  const hasHydratedFromCloudRef = useRef(false);
  const presenceMapRef = useRef<Record<string, TeacherPresenceRecord>>({});

  // Merge live presence telemetry onto any teachers list so stale master snapshots never overwrite live online/offline status
  const mergeTeachersWithPresence = useCallback((teachersList: Teacher[]): Teacher[] => {
    if (!Array.isArray(teachersList)) return [];
    const pMap = presenceMapRef.current;
    const now = Date.now();
    return teachersList.map((t) => {
      if (!t || !t.id) return t;
      const p = pMap[t.id];
      const tHb = typeof t.lastHeartbeatAt === 'number' && t.lastHeartbeatAt > 0
        ? t.lastHeartbeatAt
        : t.lastActive
        ? new Date(t.lastActive).getTime()
        : 0;

      if (p && (p.updatedAt || p.lastHeartbeatAt || 0) >= tHb) {
        if (p.status === 'offline') {
          return {
            ...t,
            status: 'offline',
            lastActive: p.lastActive || t.lastActive,
            lastHeartbeatAt: p.lastHeartbeatAt || p.updatedAt,
            manualOverride: false,
            activeModule: undefined,
            currentView: undefined,
            currentActivity: undefined,
          };
        }
        const isLiveFresh = Boolean(p.manualOverride) || (p.lastHeartbeatAt > 0 && now - p.lastHeartbeatAt <= PRESENCE_STALE_MS);
        return {
          ...t,
          status: isLiveFresh ? 'online' : 'offline',
          hasLoggedIn: true,
          lastActive: p.lastActive || t.lastActive,
          lastHeartbeatAt: p.lastHeartbeatAt,
          manualOverride: Boolean(p.manualOverride),
          activeModule: isLiveFresh ? (p.activeModule || t.activeModule) : undefined,
          currentView: isLiveFresh ? (p.currentView || t.currentView) : undefined,
          currentActivity: isLiveFresh ? (p.currentActivity || t.currentActivity) : undefined,
          activeAssessmentId: p.activeAssessmentId ?? t.activeAssessmentId,
          activeAssessmentInfo: p.activeAssessmentInfo ?? t.activeAssessmentInfo,
        };
      }

      // No fresher presence record in map: guard against stale zombie 'online' flags
      if (t.status === 'online' && !t.manualOverride) {
        if (!tHb || now - tHb > PRESENCE_STALE_MS) {
          return {
            ...t,
            status: 'offline',
            activeModule: undefined,
            currentView: undefined,
            currentActivity: undefined,
          };
        }
      }
      return t;
    });
  }, []);

  // Centralized local state persistence helper:
  // - Strips heavy base64 images before writing to localStorage
  // - Never throws QuotaExceededError
  // - Saves full state (with images & timestamps) to Unified IndexedDB + Legacy IDB
  const persistLocalState = useCallback((newState: AppState) => {
    try {
      const migrated = migrateLegacyStateTimestamps(newState);
      const lightweight = cleanStateForLocalStorage(migrated);
      safeSetItem('smantri_cloud_state', JSON.stringify(lightweight));
      saveUnifiedStateToIDB(migrated).catch(() => {});
      saveStateToIndexedDB(migrated).catch(() => {});
      createRollingSnapshot(migrated, 'auto_checkpoint', { minIntervalMs: 120000 })
        .then((created) => {
          if (created) {
            listRollingSnapshotsMeta().then(setRollingSnapshots).catch(() => {});
          }
        })
        .catch(() => {});
      const activeUserId = currentUserRef.current?.id || safeGetItem('smantri_user_id');
      if (activeUserId && Array.isArray(migrated.teachers)) {
        const matched = migrated.teachers.find((t) => t.id === activeUserId);
        if (matched) {
          const serialized = JSON.stringify(matched);
          safeSetItem('smantri_user_profile', serialized);
          safeSetItem('smantri_active_user_profile', serialized);
          try {
            sessionStorage.setItem('smantri_user_profile', serialized);
          } catch {}
        }
      }
    } catch (e) {
      console.warn('[SafeStorage] Persist local state error:', e);
    }
  }, []);

  // Sync state to cloud backend server with Hydration Guard, Zero-Reset Guard, and persistent Outbox
  const syncStateToServer = useCallback(async (
    incomingState: AppState,
    immediate: boolean = false,
    sliceHint: StateSliceName = 'all',
    options?: { explicitAction?: boolean }
  ) => {
    const prev = stateRef.current;

    // 0a. Strict Hydration Guard: Block auto-saves / pushes before local IDB finishes hydrating
    if (!hydrationStatusRef.current.isHydrated && !options?.explicitAction) {
      console.warn('[HydrationGuard] Blocked premature save/sync before local hydration completed.');
      return Promise.resolve(false);
    }

    // 0b. Zero-Reset & Destructive Overwrite Guard: Reject suspicious mass empty / reset-to-zero mutations
    const safetyCheck = validateSafeStateTransition(prev, incomingState, {
      isHydrated: hydrationStatusRef.current.isHydrated,
      explicitAction: options?.explicitAction,
    });
    if (!safetyCheck.allowed) {
      console.error('[ZeroResetGuard]', safetyCheck.reason);
      return Promise.resolve(false);
    }

    const curVer = Number(prev?.version) || 1;
    const targetVer = Math.max(curVer + 1, (Number(incomingState.version) || 1) + 1);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const newState: AppState = migrateLegacyStateTimestamps({
      ...incomingState,
      version: targetVer,
      lastUpdated: nowIso,
    });

    let effectiveSlice: StateSliceName = sliceHint;
    let multiChangedSlices: StateSliceName[] = [];

    // Smart Delta Detection: Deteksi otomatis semua field AppState yang bermutasi.
    if (effectiveSlice === 'all' && prev) {
      const candidateSlices: StateSliceName[] = [
        'examManagement',
        'teachers',
        'students',
        'classes',
        'subjects',
        'assessments',
        'schoolInfo',
        'announcements',
        'calendarEvents',
        'aiStudioPrompts',
        'beritaAcaraList',
        'feedbacks',
        'supervisiCatatanList',
        'litnumScheduleConfig',
        'litnumRecords',
        'raportPendidikanDocs',
        'bkProfiles',
        'bkEmotionLogs',
        'bkReferrals',
        'bkCounselingLogs',
        'bkHabitLogs',
        'dailyAttendances',
        'jadwalMengajar',
        'jurnalMengajar',
        'absensiMapelDetails',
        'gradeRecapSheets',
        'historicalLegers',
        'notifications',
        'archives',
        'deletedIds',
        'grades',
        'competencies',
        'bkData',
        'aiPrompts',
        'academicCalendar',
      ];
      const changedSlices = candidateSlices.filter((k) => (prev as any)[k] !== (incomingState as any)[k]);
      if (changedSlices.length === 1) {
        effectiveSlice = changedSlices[0];
      } else if (changedSlices.length > 1 && changedSlices.length <= 8) {
        multiChangedSlices = changedSlices;
      }
    }

    // 1. Optimistic UI (<16ms) + Instant Local/IndexedDB Persistence
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);

    const slicePayload = effectiveSlice === 'all'
      ? newState
      : (newState as any)[effectiveSlice] !== undefined
      ? (newState as any)[effectiveSlice]
      : newState;

    const myDeviceId = crossTabSyncEngine.getDeviceId();
    const txId = generateTxId(myDeviceId);
    const deltaPatch =
      effectiveSlice !== 'all' && prev
        ? computeDeltaPatch((prev as any)[effectiveSlice], slicePayload, nowMs, txId)
        : undefined;

    const singleTouchedEntityId =
      deltaPatch?.mode === 'delta'
        ? (deltaPatch.entityPatches?.length === 1 && !deltaPatch.upserts?.length
            ? String(deltaPatch.entityPatches[0].id)
            : deltaPatch.upserts?.length === 1 && !deltaPatch.entityPatches?.length
            ? String(deltaPatch.upserts[0].id)
            : undefined)
        : undefined;

    const syncEvt = {
      metadata: {
        id: txId,
        txId,
        updatedAt: nowIso,
        updatedAtMs: nowMs,
        timestamp: nowMs,
        deviceId: myDeviceId,
        tabId: crossTabSyncEngine.getTabId(),
        version: targetVer,
      },
      payload: {
        slice: effectiveSlice,
        entityId: singleTouchedEntityId,
        action: 'PATCH' as const,
        data: slicePayload,
        delta: deltaPatch,
      },
      source: 'local' as const,
    };

    // 2. Zero-delay Cross-Tab Broadcast (BroadcastChannel 'simantri_realtime_sync' + storage fallback)
    try {
      crossTabSyncEngine.broadcast(syncEvt);
    } catch (e) {}

    syncChannelRef.current?.postMessage({
      type: 'STATE_UPDATED',
      slice: effectiveSlice,
      version: targetVer,
      lastUpdated: nowIso,
      timestamp: nowMs,
    });

    try {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('simantri:state-updated', {
            detail: { version: targetVer, slice: effectiveSlice, lastUpdated: nowIso },
          })
        );
      }
    } catch (e) {}

    // 3. Single Unified Adaptive Cloud Transport (Coalesced Delta Patch on 3G/weak 4G, Instant on 4G/5G/Fiber, IndexedDB Queue on Offline)
    setIsSyncing(true);
    isSyncingRef.current = true;
    cloudRealtimeSyncEngine.updateSyncCursor(nowMs, targetVer);

    const getPriorityForSlice = (sl: StateSliceName) =>
      sl === 'examManagement' ||
      sl === 'dailyAttendances' ||
      sl === 'jurnalMengajar' ||
      sl === 'absensiMapelDetails' ||
      sl === 'schoolInfo'
        ? 'CRITICAL'
        : sl === 'assessments' ||
          sl === 'gradeRecapSheets' ||
          sl === 'jadwalMengajar' ||
          sl === 'teachers' ||
          sl === 'students'
        ? 'HIGH'
        : 'NORMAL';

    if (multiChangedSlices.length > 1 && prev) {
      // Batch multiple changed slices as compact deltas via /api/state/batch-patch (avoids full AppState upload)
      const promises = multiChangedSlices.map((sl) => {
        const slPayload = (newState as any)[sl];
        const slTxId = generateTxId(myDeviceId);
        const slDelta = computeDeltaPatch((prev as any)[sl], slPayload, nowMs, slTxId);
        const slEntityId =
          slDelta?.mode === 'delta'
            ? (slDelta.entityPatches?.length === 1 && !slDelta.upserts?.length
                ? String(slDelta.entityPatches[0].id)
                : slDelta.upserts?.length === 1 && !slDelta.entityPatches?.length
                ? String(slDelta.upserts[0].id)
                : undefined)
            : undefined;
        const slEvt = {
          metadata: {
            id: slTxId,
            txId: slTxId,
            updatedAt: nowIso,
            updatedAtMs: nowMs,
            timestamp: nowMs,
            deviceId: myDeviceId,
            tabId: crossTabSyncEngine.getTabId(),
            version: targetVer,
          },
          payload: {
            slice: sl,
            entityId: slEntityId,
            action: 'PATCH' as const,
            data: slPayload,
            delta: slDelta,
          },
          source: 'local' as const,
        };
        return networkAdaptiveEngine.enqueueMutation(slEvt, getPriorityForSlice(sl), { immediate });
      });

      Promise.allSettled(promises)
        .then(() => {
          setPendingMutationCount(networkAdaptiveEngine.getPendingQueueCount());
          setFailedMutationCount(networkAdaptiveEngine.getFailedQueueCount());
          if (networkAdaptiveEngine.getPendingQueueCount() === 0 && networkAdaptiveEngine.getFailedQueueCount() === 0) {
            const timeNow = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
            setLastSyncTime(timeNow);
            safeSetItem('smantri_last_synced_time', timeNow);
          }
          safeRemoveItem('smantri_pending_sync');
        })
        .finally(() => {
          setIsSyncing(false);
          isSyncingRef.current = false;
        });
    } else if (effectiveSlice === 'all') {
      adaptiveSyncEngine
        .requestSync({
          slice: effectiveSlice,
          payload: slicePayload,
          version: targetVer,
          immediate,
          onCompleted: (success) => {
            setIsSyncing(false);
            isSyncingRef.current = false;
            if (success) {
              const timeNow = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
              setLastSyncTime(timeNow);
              safeSetItem('smantri_last_synced_time', timeNow);
              safeRemoveItem('smantri_pending_sync');
            }
          },
        })
        .catch(() => {
          setIsSyncing(false);
          isSyncingRef.current = false;
        });
    } else {
      const syncPriority = getPriorityForSlice(effectiveSlice);
      networkAdaptiveEngine
        .enqueueMutation(syncEvt, syncPriority, { immediate })
        .then(() => {
          setPendingMutationCount(networkAdaptiveEngine.getPendingQueueCount());
          setFailedMutationCount(networkAdaptiveEngine.getFailedQueueCount());
          if (networkAdaptiveEngine.getPendingQueueCount() === 0 && networkAdaptiveEngine.getFailedQueueCount() === 0) {
            const timeNow = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
            setLastSyncTime(timeNow);
            safeSetItem('smantri_last_synced_time', timeNow);
          }
          safeRemoveItem('smantri_pending_sync');
        })
        .catch(() => {})
        .finally(() => {
          setIsSyncing(false);
          isSyncingRef.current = false;
        });
    }

    return Promise.resolve(true);
  }, [persistLocalState]);

  const currentUserRef = useRef<Teacher | null>(currentUser);
  currentUserRef.current = currentUser;
  const sessionFingerprintRef = useRef<string | null>(
    currentUser ? getCredentialFingerprint(currentUser) : null
  );
  const selectedModuleRef = useRef<AppModuleType>(selectedModule);
  selectedModuleRef.current = selectedModule;
  const currentViewRef = useRef<string>(currentView);
  currentViewRef.current = currentView;
  const selectedAssessmentIdRef = useRef<string | null>(selectedAssessmentId);
  selectedAssessmentIdRef.current = selectedAssessmentId;
  const showToastRef = useRef<(title: string, message: string, type?: 'success' | 'error' | 'info' | 'warning') => void>(() => {});

  const reconcileActiveSessionWithCloudTeachers = useCallback((teachersList: Teacher[] | undefined, options?: { fromCloud?: boolean }) => {
    if (!Array.isArray(teachersList) || teachersList.length === 0) return;
    const savedUserId = currentUserRef.current?.id || safeGetItem('smantri_user_id') || sessionStorage.getItem('smantri_user_id');
    if (!savedUserId) return;

    const matchedRaw = teachersList.find((t) => t && t.id === savedUserId);
    const isBuiltInFallback = savedUserId === 'tch-admin' || savedUserId === 'tch-operator' || savedUserId === 'tch-kepsek';

    if (!matchedRaw) {
      if (options?.fromCloud && !isBuiltInFallback && currentUserRef.current) {
        clearAuthenticatedSessionStorage();
        markStaffLoggedOutForPortalLanding();
        setCurrentUserState(null);
        currentUserRef.current = null;
        sessionFingerprintRef.current = null;
        setSelectedModuleState('portal');
        selectedModuleRef.current = 'portal';
        showToastRef.current(
          'Sesi Berakhir',
          'Akun Anda telah dihapus oleh Administrator/Operator. Silakan hubungi Operator Sekolah.',
          'error'
        );
      }
      return;
    }

    const matched = normalizeTeacherRecord(matchedRaw);
    if (!isTeacherAccountActive(matched)) {
      clearAuthenticatedSessionStorage();
      markStaffLoggedOutForPortalLanding();
      setCurrentUserState(null);
      currentUserRef.current = null;
      sessionFingerprintRef.current = null;
      setSelectedModuleState('portal');
      selectedModuleRef.current = 'portal';
      showToastRef.current(
        'Akun Dinonaktifkan',
        'Akun Anda telah dinonaktifkan oleh Administrator/Operator. Silakan hubungi Operator Sekolah.',
        'error'
      );
      return;
    }

    const nextFingerprint = getCredentialFingerprint(matched);
    const prevFingerprint = sessionFingerprintRef.current;

    if (prevFingerprint && options?.fromCloud && prevFingerprint !== nextFingerprint) {
      clearAuthenticatedSessionStorage();
      markStaffLoggedOutForPortalLanding();
      setCurrentUserState(null);
      currentUserRef.current = null;
      sessionFingerprintRef.current = null;
      setSelectedModuleState('portal');
      selectedModuleRef.current = 'portal';
      showToastRef.current(
        'Kredensial Akun Diperbarui',
        'Username atau password akun Anda baru saja diubah oleh Admin/Operator. Silakan login kembali dengan data terbaru.',
        'info'
      );
      return;
    }

    // Seamless profile/role/mapel/wali kelas update without losing work
    setCurrentUserState(matched);
    currentUserRef.current = matched;
    sessionFingerprintRef.current = nextFingerprint;
    persistAuthenticatedSession(matched);
  }, []);

  // Real-Time Module Switch Handler:
  // When teacher switches module (e.g. from sumatif to portal/bk/kesiswaan/cbt),
  // immediately update their activeModule in state.teachers and publish via teacher_presence,
  // causing monitors across all devices to reflect the change with zero delay.
  useEffect(() => {
    setSelectedModuleRef.current = (module: AppModuleType) => {
      setSelectedModuleState(module);
      selectedModuleRef.current = module;
      if (typeof window !== 'undefined') {
        safeSetItem('smantri_selected_module', module);
      }

      const cur = stateRef.current;
      const curUser = currentUserRef.current;
      if (cur && curUser && Array.isArray(cur.teachers)) {
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const targetAsm = curUser.activeAssessmentId
          ? (cur.assessments || []).find((a) => a.id === curUser.activeAssessmentId)
          : null;
        const asmInfo = targetAsm ? `${targetAsm.mataPelajaran} • Kelas ${targetAsm.kelas} (${targetAsm.jenis})` : curUser.activeAssessmentInfo;

        const curVw = currentViewRef.current || 'dashboard';
        const curAct = getActivityDescription(curVw, asmInfo, module, curUser, cur);
        const keepStatus: 'online' | 'offline' =
          curUser.status === 'offline' || (typeof navigator !== 'undefined' && !navigator.onLine)
            ? 'offline'
            : 'online';

        const updatedTeachers = cur.teachers.map((t) => {
          if (t.id === curUser.id) {
            return {
              ...t,
              status: keepStatus,
              activeModule: keepStatus === 'online' ? module : undefined,
              currentView: keepStatus === 'online' ? curVw : undefined,
              lastActive: nowIso,
              lastHeartbeatAt: nowMs,
              currentActivity: keepStatus === 'online' ? curAct : undefined,
            };
          }
          return t;
        });
        const newState = { ...cur, teachers: updatedTeachers };
        stateRef.current = newState;
        setState(newState);
        persistLocalState(newState);
        syncChannelRef.current?.postMessage({
          type: 'TEACHER_MODULE_CHANGED',
          teacherId: curUser.id,
          status: keepStatus,
          module,
          view: curVw,
          currentActivity: curAct,
          timestamp: nowIso,
        });
        if (keepStatus === 'online') {
          publishTeacherPresence({
            teacherId: curUser.id,
            status: 'online',
            activeModule: module,
            currentView: curVw,
            currentActivity: curAct,
            activeAssessmentId: targetAsm?.id || curUser.activeAssessmentId,
            activeAssessmentInfo: asmInfo,
            manualOverride: Boolean(curUser.manualOverride),
          });
        }
      }
    };
  }, [persistLocalState]);

  // Real-Time Login & Logout Handler:
  // Automatically detects teacher accounts on login, updates status to online & module,
  // and immediately removes them from monitors on logout.
  const setCurrentUser = useCallback((user: Teacher | null) => {
    // 1. Immediately capture the teacher being logged in/out before state/storage is mutated
    const previousUser = currentUserRef.current;
    const targetUserId = user?.id ||
      previousUser?.id ||
      sessionStorage.getItem('smantri_user_id') ||
      safeGetItem('smantri_user_id') ||
      safeGetItem('smantri_last_user_info_id');

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    if (user) {
      const onlineStatus: 'online' | 'offline' =
        typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online';
      const curMod = selectedModuleRef.current || 'sumatif';
      const curVw = currentViewRef.current || 'dashboard';
      const cur = stateRef.current;
      const teacherMapel = user.mataPelajaran?.[0];
      const targetAsm = cur
        ? (cur.assessments || []).find(
            (a) => a.guruId === user.id || a.guruPengampu === user.nama || (teacherMapel && a.mataPelajaran === teacherMapel)
          )
        : undefined;
      const asmInfo = targetAsm ? `${targetAsm.mataPelajaran} • Kelas ${targetAsm.kelas} (${targetAsm.jenis})` : undefined;
      const curAct = getActivityDescription(curVw, asmInfo, curMod, user, cur);

      const liveUser: Teacher = {
        ...user,
        status: onlineStatus,
        hasLoggedIn: true,
        lastLogin: nowIso,
        lastActive: nowIso,
        lastHeartbeatAt: nowMs,
        manualOverride: false,
        activeModule: onlineStatus === 'online' ? curMod : undefined,
        currentView: onlineStatus === 'online' ? curVw : undefined,
        activeAssessmentId: targetAsm?.id,
        activeAssessmentInfo: asmInfo,
        currentActivity: onlineStatus === 'online' ? curAct : undefined,
      };

      const normalizedLiveUser = normalizeTeacherRecord(liveUser);
      setCurrentUserState(normalizedLiveUser);
      currentUserRef.current = normalizedLiveUser;
      sessionFingerprintRef.current = getCredentialFingerprint(normalizedLiveUser);

      persistAuthenticatedSession(normalizedLiveUser);
      safeSetItem('smantri_last_user_info_id', normalizedLiveUser.id);
      safeSetItem('smantri_last_user_info', JSON.stringify({
        id: normalizedLiveUser.id,
        username: normalizedLiveUser.username,
        nama: normalizedLiveUser.nama,
        role: normalizedLiveUser.role,
      }));

      if (cur && Array.isArray(cur.teachers)) {
        const updatedTeachers = cur.teachers.map((t) => (t.id === liveUser.id ? { ...t, ...liveUser } : t));
        const newState = { ...cur, teachers: updatedTeachers };
        stateRef.current = newState;
        setState(newState);
        persistLocalState(newState);

        // Zero-delay broadcast + teacher_presence store + backend keepalive
        syncChannelRef.current?.postMessage({
          type: 'TEACHER_LOGGED_IN',
          teacherId: liveUser.id,
          status: onlineStatus,
          module: curMod,
          view: curVw,
          currentActivity: curAct,
          timestamp: nowIso,
        });

        publishTeacherPresence({
          teacherId: liveUser.id,
          status: onlineStatus,
          activeModule: curMod,
          currentView: curVw,
          currentActivity: curAct,
          activeAssessmentId: targetAsm?.id,
          activeAssessmentInfo: asmInfo,
          manualOverride: false,
        });

        syncStateToServer(newState, true, 'teachers');
      } else {
        publishTeacherPresence({
          teacherId: liveUser.id,
          status: onlineStatus,
          activeModule: curMod,
          currentView: curVw,
          currentActivity: curAct,
          activeAssessmentId: targetAsm?.id,
          activeAssessmentInfo: asmInfo,
          manualOverride: false,
        });
      }
    } else {
      setCurrentUserState(null);
      currentUserRef.current = null;
      sessionFingerprintRef.current = null;
      setSelectedModuleState('portal');
      selectedModuleRef.current = 'portal';
      setCurrentViewRaw('dashboard');
      currentViewRef.current = 'dashboard';
      markStaffLoggedOutForPortalLanding();
      clearAuthenticatedSessionStorage();

      const teacherToLogout = targetUserId;
      if (teacherToLogout) {
        releaseTabLease(teacherToLogout, true);
        const cur = stateRef.current;
        if (cur && Array.isArray(cur.teachers)) {
          const updatedTeachers = cur.teachers.map((t) => {
            if (t.id === teacherToLogout) {
              return {
                ...t,
                status: 'offline' as const,
                activeModule: undefined,
                currentView: undefined,
                currentActivity: undefined,
                lastActive: nowIso,
                lastHeartbeatAt: nowMs,
                manualOverride: false,
              };
            }
            return t;
          });
          const newState = { ...cur, teachers: updatedTeachers };
          stateRef.current = newState;
          setState(newState);
          persistLocalState(newState);

          syncChannelRef.current?.postMessage({
            type: 'TEACHER_LOGGED_OUT',
            teacherId: teacherToLogout,
            status: 'offline',
            timestamp: nowIso,
          });

          publishTeacherPresence({
            teacherId: teacherToLogout,
            status: 'offline',
            manualOverride: false,
          });

          syncStateToServer(newState, true, 'teachers');
        } else {
          publishTeacherPresence({
            teacherId: teacherToLogout,
            status: 'offline',
            manualOverride: false,
          });
        }
      }
    }
  }, [syncStateToServer, persistLocalState]);

  const setSelectedAssessmentId = useCallback((id: string | null) => {
    setSelectedAssessmentIdState(id);
    selectedAssessmentIdRef.current = id;
    if (id) {
      safeSetItem('smantri_last_assessment_id', id);
    } else {
      safeRemoveItem('smantri_last_assessment_id');
    }

    const cur = stateRef.current;
    const curUser = currentUserRef.current;
    if (cur && curUser && Array.isArray(cur.teachers)) {
      const targetAsm = id ? (cur.assessments || []).find((a) => a.id === id) : null;
      const infoStr = targetAsm ? `${targetAsm.mataPelajaran} • Kelas ${targetAsm.kelas} (${targetAsm.jenis})` : undefined;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const curMod = selectedModuleRef.current || 'sumatif';
      const curVw = currentViewRef.current || 'dashboard';
      const curAct = getActivityDescription(curVw, infoStr, curMod, curUser, cur);

      const updatedTeachers = cur.teachers.map((t) => {
        if (t.id === curUser.id) {
          return {
            ...t,
            activeAssessmentId: id || undefined,
            activeAssessmentInfo: infoStr,
            lastActive: nowIso,
            lastHeartbeatAt: nowMs,
            currentActivity: curAct,
          };
        }
        return t;
      });
      const newState = { ...cur, teachers: updatedTeachers };
      stateRef.current = newState;
      setState(newState);
      persistLocalState(newState);

      syncChannelRef.current?.postMessage({
        type: 'TEACHER_ASSESSMENT_CHANGED',
        teacherId: curUser.id,
        activeAssessmentId: id || undefined,
        activeAssessmentInfo: infoStr,
        currentActivity: curAct,
        timestamp: nowIso,
      });

      if (curUser.status !== 'offline' && (typeof navigator === 'undefined' || navigator.onLine)) {
        publishTeacherPresence({
          teacherId: curUser.id,
          status: 'online',
          activeModule: curMod,
          currentView: curVw,
          currentActivity: curAct,
          activeAssessmentId: id || undefined,
          activeAssessmentInfo: infoStr,
          manualOverride: Boolean(curUser.manualOverride),
        });
      }
    }
  }, [persistLocalState]);

  // Function to set current active view state with real-time activity tracking
  const setCurrentView = useCallback((view: string) => {
    setCurrentViewRaw(view);
    currentViewRef.current = view;
    safeSetItem('smantri_last_view', view);
    window.scrollTo({ top: 0, behavior: 'smooth' });

    const cur = stateRef.current;
    const curUser = currentUserRef.current;
    if (cur && curUser && Array.isArray(cur.teachers)) {
      const targetAsm = curUser.activeAssessmentId
        ? (cur.assessments || []).find((a) => a.id === curUser.activeAssessmentId)
        : null;
      const asmInfo = targetAsm ? `${targetAsm.mataPelajaran} • Kelas ${targetAsm.kelas} (${targetAsm.jenis})` : curUser.activeAssessmentInfo;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const curMod = selectedModuleRef.current || 'sumatif';
      const curAct = getActivityDescription(view, asmInfo, curMod, curUser, cur);
      const keepStatus: 'online' | 'offline' =
        curUser.status === 'offline' || (typeof navigator !== 'undefined' && !navigator.onLine)
          ? 'offline'
          : 'online';

      const updatedTeachers = cur.teachers.map((t) => {
        if (t.id === curUser.id) {
          return {
            ...t,
            status: keepStatus,
            currentView: keepStatus === 'online' ? view : undefined,
            lastActive: nowIso,
            lastHeartbeatAt: nowMs,
            currentActivity: keepStatus === 'online' ? curAct : undefined,
          };
        }
        return t;
      });
      const newState = { ...cur, teachers: updatedTeachers };
      stateRef.current = newState;
      setState(newState);
      persistLocalState(newState);
      syncChannelRef.current?.postMessage({
        type: 'TEACHER_VIEW_CHANGED',
        teacherId: curUser.id,
        status: keepStatus,
        module: curMod,
        view,
        currentActivity: curAct,
        timestamp: nowIso,
      });
      if (keepStatus === 'online') {
        publishTeacherPresence({
          teacherId: curUser.id,
          status: 'online',
          activeModule: curMod,
          currentView: view,
          currentActivity: curAct,
          activeAssessmentId: targetAsm?.id || curUser.activeAssessmentId,
          activeAssessmentInfo: asmInfo,
          manualOverride: Boolean(curUser.manualOverride),
        });
      }
    }
  }, [persistLocalState]);

  // Cache to track recent toasts and prevent duplicate/flooding toasts
  const recentToastsRef = useRef<Map<string, number>>(new Map());

  const showToast = useCallback((title: string, message: string, type: 'success' | 'error' | 'info' | 'warning' = 'success') => {
    // 1. Strictly block any unwanted background sync toasts
    const lowerTitle = (title || '').toLowerCase();
    const lowerMsg = (message || '').toLowerCase();
    if (
      lowerTitle.includes('sinkronisasi database') ||
      lowerMsg.includes('disinkronkan secara otomatis') ||
      lowerTitle.includes('.json real-time')
    ) {
      return;
    }

    // 2. Prevent identical toast flooding (deduplicate within 4 seconds window)
    const key = `${type}::${title}::${message}`;
    const now = Date.now();
    const lastShown = recentToastsRef.current.get(key) || 0;
    if (now - lastShown < 4000) {
      return; // Skip duplicate toast
    }
    recentToastsRef.current.set(key, now);

    // Housekeeping: clean up old toast keys from map
    if (recentToastsRef.current.size > 50) {
      for (const [k, time] of recentToastsRef.current.entries()) {
        if (now - time > 15000) recentToastsRef.current.delete(k);
      }
    }

    // 3. Add toast and cap maximum visible toasts to 3
    const id = `toast-${now}-${Math.random()}`;
    setToasts((prev) => {
      // Filter out any older duplicate with the exact same content
      const filtered = prev.filter((t) => t.title !== title || t.message !== message);
      // Keep at most 2 previous toasts + 1 new toast = max 3
      const capped = filtered.slice(-2);
      return [...capped, { id, title, message, type }];
    });

    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);
  showToastRef.current = showToast;

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Helper to safely load latest local state from localStorage ONLY when no un-synced Outbox changes exist and localStorage is strictly newer
  const reloadFromLocalStorage = useCallback(() => {
    if (networkAdaptiveEngine.getPendingQueueCount() > 0) return;
    const rawLocal = safeGetItem('smantri_cloud_state') || safeGetItem('smantri_app_state');
    if (rawLocal) {
      try {
        const parsed = JSON.parse(rawLocal);
        if (parsed && typeof parsed === 'object') {
          const cur = stateRef.current;
          const curVer = cur?.version || 0;
          const localVer = parsed.version || 0;
          if (!cur || localVer > curVer) {
            const cachedPhotos = getCachedTeacherPhotos();
            if (Array.isArray(parsed.teachers)) {
              parsed.teachers = parsed.teachers.map((t: Teacher) =>
                !t.fotoUrl && cachedPhotos[t.id] ? { ...t, fotoUrl: cachedPhotos[t.id] } : t
              );
            }
            // Preserve local scannedImages that were stripped from localStorage
            if (cur && Array.isArray(parsed.assessments) && Array.isArray(cur.assessments)) {
              const localSubImgs = new Map<string, { scannedImage?: string; scannedImages?: string[] }>();
              cur.assessments.forEach((asm) => {
                (asm.submissions || []).forEach((sub) => {
                  if (sub.scannedImage || (sub.scannedImages && sub.scannedImages.length > 0)) {
                    localSubImgs.set(`${asm.id}_${sub.studentId}`, {
                      scannedImage: sub.scannedImage,
                      scannedImages: sub.scannedImages,
                    });
                  }
                });
              });
              parsed.assessments = parsed.assessments.map((a: any) => ({
                ...a,
                submissions: Array.isArray(a.submissions)
                  ? a.submissions.map((sub: any) => {
                      const imgs = localSubImgs.get(`${a.id}_${sub.studentId}`);
                      return imgs
                        ? { ...sub, scannedImage: sub.scannedImage || imgs.scannedImage, scannedImages: sub.scannedImages || imgs.scannedImages }
                        : sub;
                    })
                  : a.submissions,
              }));
            }
            let cleanCached = deduplicateAppState(migrateLegacyStateTimestamps(parsed));
            cleanCached = normalizeStateSubjects(cleanCached);
            stateRef.current = cleanCached;
            setState(cleanCached);

            const savedUserId = safeGetItem('smantri_user_id') || sessionStorage.getItem('smantri_user_id');
            if (savedUserId && cleanCached.teachers) {
              const found = cleanCached.teachers.find((t: Teacher) => t.id === savedUserId);
              if (found) {
                setCurrentUserState(found);
                safeSetItem('smantri_user_profile', JSON.stringify(found));
                safeSetItem('smantri_active_user_profile', JSON.stringify(found));
              }
            }
          }
        }
      } catch (e) {}
    }
  }, []);

  // Fetch state from cloud server while strictly respecting Hydration Guard and Outbox Priority
  const refreshState = useCallback(async (silent = false, forceLocalReload = false, forceCloudCheck = false) => {
    // Wait until initial IDB hydration finishes so cloud fetch can never race with offline IndexedDB load
    if (!hydrationStatusRef.current.isHydrated) {
      return;
    }

    if (forceLocalReload) {
      reloadFromLocalStorage();
    }

    if (isSyncingRef.current) {
      return;
    }

    // Drain any queued local Outbox mutations FIRST before pulling from cloud
    if ((typeof navigator === 'undefined' || navigator.onLine) && networkAdaptiveEngine.getPendingQueueCount() > 0) {
      try {
        await networkAdaptiveEngine.drainQueue();
      } catch {}
    }

    const protection = await getActiveOutboxProtection();

    const mustHydrateCloud = !hasHydratedFromCloudRef.current || !silent || !stateRef.current || forceCloudCheck;

    // Incremental Delta Sync (NO full table fetch; uses ETag / If-None-Match 304)
    let shouldFetchFullState = !hasHydratedFromCloudRef.current || !silent || !stateRef.current;
    if (!shouldFetchFullState && stateRef.current) {
      try {
        const deltaStart = Date.now();
        const deltaRes = await cloudRealtimeSyncEngine.pullDeltas();
        if (deltaRes.notModified) {
          setIsOnline(true);
          return;
        }
        smartNetworkAdapter.recordLatency(Date.now() - deltaStart);

        if (deltaRes.requiresBootstrap) {
          shouldFetchFullState = true;
        } else if (deltaRes.events.length > 0) {
          let nextState: any = stateRef.current;
          for (const evt of deltaRes.events) {
            const targetSlice = evt.payload.slice;
            const targetEntityId = evt.payload.entityId;
            // Strict Outbox Ownership Rule: do not overwrite locally pending slice/record
            if (
              networkAdaptiveEngine.hasPendingForSlice(targetSlice, targetEntityId) ||
              protection.protectedSlices.has('all')
            ) {
              continue;
            }
            if (targetSlice === 'all' && evt.payload.data && typeof evt.payload.data === 'object') {
              const protectedMerged = mergeRemoteStateWithOutboxProtection(
                nextState,
                evt.payload.data as AppState,
                protection
              );
              nextState = { ...nextState, ...protectedMerged };
            } else {
              const mergedSlice = applyDeltaToSlice(
                nextState[targetSlice],
                evt.payload.delta,
                evt.payload.data,
                evt.metadata
              );
              let resolvedSliceData =
                targetSlice === 'teachers' && Array.isArray(mergedSlice)
                  ? mergeTeachersWithPresence(mergedSlice)
                  : mergedSlice;

              // Server-wins guard for active academic period (immune to client clock skew across devices)
              if (targetSlice === 'schoolInfo' && resolvedSliceData && typeof resolvedSliceData === 'object') {
                const remoteFields =
                  evt.payload.delta?.changedFields ||
                  (evt.payload.data && typeof evt.payload.data === 'object' ? evt.payload.data : null);
                const incomingYear = remoteFields?.tahunAjaranAktif;
                const incomingSem = remoteFields?.semesterAktif;
                const remoteVer = Number(evt.metadata?.version) || 0;
                const localVer = Number(nextState.version) || 0;
                if (remoteVer >= localVer) {
                  if (typeof incomingYear === 'string' && incomingYear.trim()) {
                    resolvedSliceData = {
                      ...resolvedSliceData,
                      tahunAjaranAktif: incomingYear.trim().replace(/\s*[-\/]\s*/g, '/'),
                    };
                  }
                  if (typeof incomingSem === 'string' && incomingSem.trim()) {
                    const low = incomingSem.trim().toLowerCase();
                    resolvedSliceData = {
                      ...resolvedSliceData,
                      semesterAktif: low.includes('genap') || low === '2' ? 'Genap' : 'Ganjil',
                    };
                  }
                }
              }

              nextState = {
                ...nextState,
                [targetSlice]: resolvedSliceData,
              };
            }
          }
          const prevYear = stateRef.current?.schoolInfo?.tahunAjaranAktif;
          const prevSem = stateRef.current?.schoolInfo?.semesterAktif;
          nextState = normalizeStateSubjects(
            deduplicateAppState(
              migrateLegacyStateTimestamps({
                ...nextState,
                version: Math.max(nextState.version || 1, deltaRes.version || 1),
                lastUpdated: new Date(deltaRes.updatedAtMs || Date.now()).toISOString(),
              })
            )
          );
          stateRef.current = nextState;
          setState(nextState);
          persistLocalState(nextState);
          if (
            typeof window !== 'undefined' &&
            (nextState.schoolInfo?.tahunAjaranAktif !== prevYear ||
              nextState.schoolInfo?.semesterAktif !== prevSem)
          ) {
            window.dispatchEvent(
              new CustomEvent('simantri:period-changed', {
                detail: {
                  tahunAjaranAktif: nextState.schoolInfo?.tahunAjaranAktif,
                  semesterAktif: nextState.schoolInfo?.semesterAktif,
                  source: 'cloud_delta',
                },
              })
            );
          }
          const timeNow = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
          setLastSyncTime(timeNow);
          safeSetItem('smantri_last_synced_time', timeNow);
          setIsOnline(true);
          return;
        } else {
          setIsOnline(true);
          return;
        }
      } catch (e) {
        return;
      }
    }

    if (!shouldFetchFullState && !mustHydrateCloud) return;

    try {
      if (!silent) setLoading(true);
      setIsSyncing(true);

      const fStart = Date.now();
      const apiOutcome = await Promise.allSettled([
        fetch(`/api/state?_t=${Date.now()}`, {
          cache: 'no-store',
          headers: {
            'Accept': 'application/json',
            'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
            'Pragma': 'no-cache',
            'Expires': '0',
          },
        }).then(async (res) => {
          if (!res.ok) return null;
          smartNetworkAdapter.recordLatency(Date.now() - fStart);
          const json = await res.json().catch(() => null);
          return json && json.success && json.data ? (json.data as AppState) : null;
        }),
      ]);

      const apiData = apiOutcome[0].status === 'fulfilled' ? apiOutcome[0].value : null;

      hasHydratedFromCloudRef.current = true;
      const nextHydration = {
        ...hydrationStatusRef.current,
        hasSyncedWithCloud: Boolean(apiData),
      };
      hydrationStatusRef.current = nextHydration;
      setHydrationStatus(nextHydration);

      const reconciledRemote: AppState | null = apiData ? migrateLegacyStateTimestamps(apiData) : null;

      const localCur = stateRef.current;
      const localVersion = Number(localCur?.version) || 0;
      const remoteVersion = Number(reconciledRemote?.version) || 0;
      const localPopulated = isPopulatedAppState(localCur);
      const remotePopulated = isPopulatedAppState(reconciledRemote);

      const shouldApplyRemote =
        reconciledRemote &&
        (!localCur ||
          remoteVersion > localVersion ||
          (remotePopulated && !localPopulated) ||
          (remoteVersion === localVersion &&
            Boolean(reconciledRemote.lastUpdated) &&
            reconciledRemote.lastUpdated !== localCur.lastUpdated));

      if (reconciledRemote && shouldApplyRemote) {
        setIsOnline(true);

        // Rolling Backup Snapshot before applying incoming cloud snapshot
        if (localCur && isPopulatedAppState(localCur)) {
          await createRollingSnapshot(localCur, 'pre_cloud_sync', { minIntervalMs: 15000 });
        }

        // Re-check latest Outbox protection and merge field-level LWW on critical nested slices
        const latestProtection = await getActiveOutboxProtection();
        let activeData: AppState = localCur
          ? mergeRemoteStateWithOutboxProtection(localCur, reconciledRemote, latestProtection)
          : reconciledRemote;

        // Protect & LWW-merge gradeRecapSheets + assessments against local state so concurrent offline edits never clobber!
        if (localCur) {
          const remoteTsMs = reconciledRemote.lastUpdated ? Date.parse(reconciledRemote.lastUpdated) || Date.now() : Date.now();
          if (Array.isArray(localCur.gradeRecapSheets) && Array.isArray(activeData.gradeRecapSheets) && !latestProtection.protectedSlices.has('gradeRecapSheets')) {
            activeData.gradeRecapSheets = applyDeltaToSlice(
              localCur.gradeRecapSheets,
              undefined,
              activeData.gradeRecapSheets,
              {
                id: 'cloud_pull_sheets',
                txId: 'cloud_pull_sheets',
                updatedAt: reconciledRemote.lastUpdated || new Date(remoteTsMs).toISOString(),
                updatedAtMs: remoteTsMs,
                timestamp: remoteTsMs,
                deviceId: 'cloud',
                tabId: 'cloud',
                version: remoteVersion,
              }
            );
          }
          if (Array.isArray(localCur.assessments) && Array.isArray(activeData.assessments) && !latestProtection.protectedSlices.has('assessments')) {
            activeData.assessments = applyDeltaToSlice(
              localCur.assessments,
              undefined,
              activeData.assessments,
              {
                id: 'cloud_pull_asm',
                txId: 'cloud_pull_asm',
                updatedAt: reconciledRemote.lastUpdated || new Date(remoteTsMs).toISOString(),
                updatedAtMs: remoteTsMs,
                timestamp: remoteTsMs,
                deviceId: 'cloud',
                tabId: 'cloud',
                version: remoteVersion,
              }
            );
          }
        }

        const allDeleted = new Set<string>([
          ...(stateRef.current?.deletedIds || []),
          ...(Array.isArray(activeData.deletedIds) ? activeData.deletedIds : []),
        ]);

        // Preserve any locally held full photos & scanned answer sheet images
        const localSubImages = new Map<string, { scannedImage?: string; scannedImages?: string[] }>();
        (stateRef.current?.assessments || []).forEach((asm) => {
          (asm.submissions || []).forEach((sub) => {
            if (sub.scannedImage || (sub.scannedImages && sub.scannedImages.length > 0)) {
              localSubImages.set(`${asm.id}_${sub.studentId}`, {
                scannedImage: sub.scannedImage,
                scannedImages: sub.scannedImages,
              });
            }
          });
        });

        activeData.assessments = (Array.isArray(activeData.assessments) ? activeData.assessments : [])
          .filter((a: any) => a && !allDeleted.has(a.id) && !isDummyRecord(a.id))
          .map((a: any) => {
            if (!Array.isArray(a.submissions)) return a;
            return {
              ...a,
              submissions: a.submissions.map((sub: any) => {
                const localImgs = localSubImages.get(`${a.id}_${sub.studentId}`);
                return localImgs
                  ? {
                      ...sub,
                      scannedImage: sub.scannedImage || localImgs.scannedImage,
                      scannedImages: sub.scannedImages || localImgs.scannedImages,
                    }
                  : sub;
              }),
            };
          });
        activeData.students = (Array.isArray(activeData.students) ? activeData.students : []).filter(
          (s: any) => s && !allDeleted.has(s.id) && !isDummyRecord(s.id)
        );
        activeData.classes = (Array.isArray(activeData.classes) ? activeData.classes : []).filter(
          (c: any) => c && !allDeleted.has(c.id) && !isDummyRecord(c.id)
        );
        activeData.subjects = (Array.isArray(activeData.subjects) ? activeData.subjects : []).filter(
          (s: any) => s && !allDeleted.has(s.id) && !isDummyRecord(s.id)
        );
        const protectedIds = new Set(['tch-admin', 'tch-operator', 'tch-kepala-sekolah']);
        const cachedPhotos = getCachedTeacherPhotos();
        activeData.teachers = (Array.isArray(activeData.teachers) ? activeData.teachers : [])
          .filter((t: any) => t && (!allDeleted.has(t.id) || protectedIds.has(t.id)) && !isDummyRecord(t.id))
          .map((t: any) => {
            const photo = t.fotoUrl || cachedPhotos[t.id];
            if (photo && !t.fotoUrl) {
              return { ...t, fotoUrl: photo };
            }
            if (t.fotoUrl) {
              setCachedTeacherPhoto(t.id, t.fotoUrl);
            }
            return t;
          });
        activeData.deletedIds = Array.from(allDeleted).slice(-1000);

        activeData = deduplicateAppState(activeData);
        activeData = normalizeStateSubjects(activeData);
        activeData = migrateLegacyStateTimestamps({
          ...activeData,
          teachers: mergeTeachersWithPresence(activeData.teachers || []),
        });

        stateRef.current = activeData;
        setState(activeData);
        cloudRealtimeSyncEngine.updateSyncCursor(
          activeData.lastUpdated ? Date.parse(activeData.lastUpdated) || Date.now() : Date.now(),
          Number(activeData.version) || 1
        );
        const timeNow = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
        setLastSyncTime(timeNow);
        safeSetItem('smantri_last_synced_time', timeNow);
        persistLocalState(activeData);

        if (Array.isArray(activeData.teachers)) {
          reconcileActiveSessionWithCloudTeachers(activeData.teachers, { fromCloud: true });
        }
      } else if (!reconciledRemote) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setIsOnline(false);
        }
      } else {
        setIsOnline(true);
        if (reconciledRemote) {
          cloudRealtimeSyncEngine.updateSyncCursor(
            reconciledRemote.lastUpdated ? Date.parse(reconciledRemote.lastUpdated) || Date.now() : Date.now(),
            Number(reconciledRemote.version) || 1
          );
        }
      }
    } catch (err) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
      }
    } finally {
      setIsSyncing(false);
      if (!silent) setLoading(false);
    }
  }, [persistLocalState, reloadFromLocalStorage, mergeTeachersWithPresence]);

  // Export complete JSON backup
  const exportBackupJSON = useCallback(() => {
    if (!state) return;
    const jsonStr = JSON.stringify(state, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const dateStr = new Date().toISOString().split('T')[0];
    const a = document.createElement('a');
    a.href = url;
    a.download = `smantri_backup_asesmen_${dateStr}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Ekspor Cadangan Berhasil', 'File cadangan data sistem (.json) telah diunduh.', 'success');
  }, [state, showToast]);

  // Import complete JSON backup
  const importBackupJSON = useCallback(async (jsonStr: string): Promise<boolean> => {
    try {
      if (!jsonStr || typeof jsonStr !== 'string') {
        showToast('Format Tidak Valid', 'File cadangan JSON tidak valid atau kosong.', 'error');
        return false;
      }

      // Strip UTF-8 Byte Order Mark (BOM) if present
      const cleanStr = jsonStr.replace(/^\uFEFF/, '').trim();

      let parsed: any;
      try {
        parsed = JSON.parse(cleanStr);
      } catch (pErr) {
        showToast('Format Tidak Valid', 'File cadangan JSON rusak atau tidak berformat JSON valid.', 'error');
        return false;
      }

      if (!parsed || typeof parsed !== 'object') {
        showToast('Format Tidak Valid', 'File cadangan JSON tidak valid.', 'error');
        return false;
      }

      // Unwrap nested structures if present (e.g., parsed.data, parsed.state, parsed.database)
      if (parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)) {
        parsed = parsed.data;
      } else if (parsed.state && typeof parsed.state === 'object' && !Array.isArray(parsed.state)) {
        parsed = parsed.state;
      } else if (parsed.database && typeof parsed.database === 'object' && !Array.isArray(parsed.database)) {
        parsed = parsed.database;
      }

      // Ensure minimal structure exists or default it gracefully
      const curState = stateRef.current;
      const normalizedData: AppState = {
        version: (Math.max(Number(curState?.version) || 0, Number(parsed.version) || 0)) + 10,
        lastUpdated: new Date().toISOString(),
        schoolInfo: parsed.schoolInfo || curState?.schoolInfo || (masterDb as any).schoolInfo,
        teachers: Array.isArray(parsed.teachers) ? parsed.teachers : (curState?.teachers || []),
        students: Array.isArray(parsed.students) ? parsed.students : (curState?.students || []),
        classes: Array.isArray(parsed.classes) ? parsed.classes : (curState?.classes || []),
        subjects: Array.isArray(parsed.subjects) ? parsed.subjects : (curState?.subjects || []),
        assessments: Array.isArray(parsed.assessments) ? parsed.assessments : (curState?.assessments || []),
        announcements: Array.isArray(parsed.announcements) ? parsed.announcements : (curState?.announcements || []),
        archives: Array.isArray(parsed.archives) ? parsed.archives : (curState?.archives || []),
        feedbacks: Array.isArray(parsed.feedbacks) ? parsed.feedbacks : (curState?.feedbacks || []),
        deletedIds: [],
        ...(parsed.litnumScheduleConfig ? { litnumScheduleConfig: parsed.litnumScheduleConfig } : {}),
        ...(parsed.litnumLogs ? { litnumLogs: parsed.litnumLogs } : {}),
        ...(parsed.cbtExams ? { cbtExams: parsed.cbtExams } : {}),
        ...(parsed.bkEntries ? { bkEntries: parsed.bkEntries } : {}),
        ...(parsed.aiStudioPrompts ? { aiStudioPrompts: parsed.aiStudioPrompts } : {}),
      };

      setLoading(true);

      // Attempt server-side import first
      let serverSuccess = false;
      let freshData: AppState = normalizedData;

      try {
        const res = await fetch('/api/state/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(normalizedData),
        });

        if (res.ok) {
          const json = await res.json().catch(() => null);
          if (json && json.success && json.data) {
            freshData = json.data;
            serverSuccess = true;
          }
        }
      } catch (netErr) {
        console.warn('[Import Server Fetch Warning]: Network/host error, falling back to client-side restore:', netErr);
      }

      // Apply imported data to client state and persist locally & via sync engine
      stateRef.current = freshData;
      setState(freshData);
      persistLocalState(freshData);

      // Force clear any pending offline sync
      safeRemoveItem('smantri_pending_sync');

      // Trigger same-browser cross-tab state refresh
      syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

      // Synchronize currently logged-in user profile with restored teachers
      const savedUserId = safeGetItem('smantri_user_id') || sessionStorage.getItem('smantri_user_id');
      if (Array.isArray(freshData.teachers) && freshData.teachers.length > 0) {
        const found = savedUserId ? freshData.teachers.find((t: Teacher) => t.id === savedUserId) : null;
        if (found) {
          setCurrentUserState(found);
          safeSetItem('smantri_user_profile', JSON.stringify(found));
        } else {
          const adminUser = freshData.teachers.find((t: Teacher) => t.role === 'admin' || t.id === 'tch-admin') || freshData.teachers[0];
          if (adminUser) {
            setCurrentUserState(adminUser);
            safeSetItem('smantri_user_id', adminUser.id);
            sessionStorage.setItem('smantri_user_id', adminUser.id);
            safeSetItem('smantri_user_profile', JSON.stringify(adminUser));
          }
        }
      }

      showToast(
        'Restorasi Berhasil',
        serverSuccess
          ? 'Seluruh data sistem berhasil dipulihkan secara bersih dan tersimpan di server & cloud.'
          : 'Data sistem berhasil dipulihkan secara lokal.',
        'success'
      );
      return true;
    } catch (err) {
      console.error('importBackupJSON Error:', err);
      showToast('Gagal Membaca File', 'Terjadi kesalahan saat memproses file JSON cadangan.', 'error');
      return false;
    } finally {
      setLoading(false);
    }
  }, [showToast, persistLocalState]);

  // Initial load + Real-time Multi-Device Polling & Cross-Tab Broadcast Channel
  useEffect(() => {
    let isMounted = true;
    const waitAndBootSync = async () => {
      // Wait for local IDB hydration to complete (strict Hydration Gate) before cloud sync
      let tries = 0;
      while (!hydrationStatusRef.current.isHydrated && tries < 60 && isMounted) {
        await new Promise((r) => setTimeout(r, 35));
        tries++;
      }
      if (!isMounted) return;
      if (typeof navigator === 'undefined' || navigator.onLine) {
        await networkAdaptiveEngine.drainQueue().catch(() => {});
        await refreshState();
      } else {
        hasHydratedFromCloudRef.current = true;
      }
    };
    waitAndBootSync();

    // BroadcastChannel for instant same-browser cross-tab & cross-window sync
    try {
      const channel = new BroadcastChannel('smantri_sync_channel');
      syncChannelRef.current = channel;
      channel.onmessage = (event) => {
        if (!event?.data) return;
        const {
          type,
          teacherId,
          status,
          module,
          view,
          currentActivity,
          activeAssessmentId,
          activeAssessmentInfo,
          manualOverride,
        } = event.data;

        if (
          type === 'TEACHER_LOGGED_IN' ||
          type === 'TEACHER_LOGGED_OUT' ||
          type === 'TEACHER_PRESENCE_UPDATED' ||
          type === 'TEACHER_MODULE_CHANGED' ||
          type === 'TEACHER_VIEW_CHANGED' ||
          type === 'TEACHER_ASSESSMENT_CHANGED'
        ) {
          if (teacherId) {
            const cur = stateRef.current;
            if (cur && Array.isArray(cur.teachers)) {
              const nowMs = Date.now();
              const nowIso = new Date(nowMs).toISOString();
              const isOnlineEvt =
                type === 'TEACHER_LOGGED_IN' ||
                (type !== 'TEACHER_LOGGED_OUT' && status !== 'offline');
              const updated = cur.teachers.map((t) => {
                if (t.id === teacherId) {
                  return {
                    ...t,
                    status: (isOnlineEvt ? 'online' : 'offline') as 'online' | 'offline',
                    lastActive: nowIso,
                    lastHeartbeatAt: nowMs,
                    ...(manualOverride !== undefined ? { manualOverride: Boolean(manualOverride) } : {}),
                    ...(isOnlineEvt
                      ? {
                          hasLoggedIn: true,
                          activeModule: module || t.activeModule || 'sumatif',
                          ...(view ? { currentView: view } : {}),
                          ...(currentActivity ? { currentActivity } : {}),
                          ...(activeAssessmentId !== undefined ? { activeAssessmentId } : {}),
                          ...(activeAssessmentInfo !== undefined ? { activeAssessmentInfo } : {}),
                        }
                      : { activeModule: undefined, currentView: undefined, currentActivity: undefined, manualOverride: false }),
                  };
                }
                return t;
              });
              const newState = { ...cur, teachers: updated };
              stateRef.current = newState;
              setState(newState);
              persistLocalState(newState);
              if (currentUserRef.current?.id === teacherId) {
                const updatedSelf = updated.find((t) => t.id === teacherId);
                if (updatedSelf) {
                  setCurrentUserState(updatedSelf);
                  currentUserRef.current = updatedSelf;
                }
              }
            }
          }
        } else if (type === 'STATE_UPDATED' || type === 'STATE_IMPORTED' || type === 'DATA_MUTATED') {
          refreshState(true);
        }
      };
    } catch (e) {}

    // Dedicated simantri_sync & simantri_realtime_sync BroadcastChannels for 0ms cross-tab auto-revalidation
    let simantriChannel: BroadcastChannel | null = null;
    let realtimeSyncChannel: BroadcastChannel | null = null;

    const handleRealtimeMessage = (event: MessageEvent) => {
      if (!event?.data) return;
      const { type, teacherId, fotoUrl, fotoUpdatedAt, teacher } = event.data;
      if (type === 'TEACHER_PROFILE_UPDATED' && teacherId) {
        if (fotoUrl) {
          setCachedTeacherPhoto(teacherId, fotoUrl);
        }
        const cur = stateRef.current;
        if (cur && Array.isArray(cur.teachers)) {
          const updated = cur.teachers.map((t) =>
            t.id === teacherId
              ? {
                  ...t,
                  ...(teacher || {}),
                  fotoUrl: fotoUrl || teacher?.fotoUrl || t.fotoUrl,
                  fotoUpdatedAt: fotoUpdatedAt || teacher?.fotoUpdatedAt || t.fotoUpdatedAt || Date.now(),
                }
              : t
          );
          const nextState = { ...cur, teachers: updated };
          stateRef.current = nextState;
          setState(nextState);
          persistLocalState(nextState);
          if (currentUserRef.current?.id === teacherId) {
            const foundUser = updated.find((t) => t.id === teacherId);
            if (foundUser) {
              setCurrentUserState(foundUser);
            }
          }
        }
      } else {
        reloadFromLocalStorage();
        refreshState(true);
      }
    };

    try {
      simantriChannel = new BroadcastChannel('simantri_sync');
      simantriChannel.onmessage = handleRealtimeMessage;
    } catch (e) {}

    try {
      realtimeSyncChannel = new BroadcastChannel('simantri_realtime_sync');
      realtimeSyncChannel.onmessage = handleRealtimeMessage;
    } catch (e) {}

    const handleCustomStateUpdated = () => {
      reloadFromLocalStorage();
    };

    // Storage Event Listener for instant same-origin multi-window/tab updates fallback
    const handleStorageChange = (e: StorageEvent) => {
      if (
        e.key === 'simantri_sync_trigger' ||
        e.key === 'smantri_cloud_state' ||
        e.key === 'smantri_app_state' ||
        e.key === 'smantri_active_user_profile' ||
        e.key === 'smantri_teacher_photos_cache'
      ) {
        reloadFromLocalStorage();
        refreshState(true);
      }
    };

    // Presence updates pushed over unified CloudRealtimeSyncEngine SSE transport
    const unsubPresenceStream = cloudRealtimeSyncEngine.subscribePresence((payload) => {
      const { teacherId, status, teacher } = payload;
      const cur = stateRef.current;
      if (cur && Array.isArray(cur.teachers) && teacherId) {
        const nowIso = new Date().toISOString();
        const isTeacherOnline = status === 'online';
        const updated = cur.teachers.map((t) => {
          if (t.id === teacherId) {
            return teacher || {
              ...t,
              status: (isTeacherOnline ? 'online' : 'offline') as 'online' | 'offline',
              lastActive: nowIso,
              ...(isTeacherOnline ? { hasLoggedIn: true } : { activeModule: undefined, currentActivity: undefined }),
            };
          }
          return t;
        });
        const newState = { ...cur, teachers: updated };
        stateRef.current = newState;
        setState(newState);
        persistLocalState(newState);
      }
    });

    // Hybrid Smart Delta Polling (ETag 304 fallback when mobile ISP blocks persistent SSE, or adaptive verification)
    let pollTimeoutId: any = null;

    const runSmartDeltaPoll = async () => {
      if (!isMounted) return;
      if (document.visibilityState === 'visible' && !isSyncingRef.current && navigator.onLine) {
        await refreshState(true);
      }
      if (isMounted) {
        const baseInterval = smartNetworkAdapter.getProfile().pollIntervalMs;
        // When SSE is actively streaming deltas, relax fallback poll interval to 45s to save battery & quota
        const effectiveInterval = cloudRealtimeSyncEngine.isSseHealthy()
          ? Math.max(baseInterval, 45000)
          : Math.max(Math.min(baseInterval, 15000), 12000);
        pollTimeoutId = setTimeout(runSmartDeltaPoll, effectiveInterval);
      }
    };

    pollTimeoutId = setTimeout(runSmartDeltaPoll, 15000);

    const unsubNetwork = smartNetworkAdapter.subscribe((profile) => {
      setNetworkProfile(profile);
      if (pollTimeoutId) {
        clearTimeout(pollTimeoutId);
        pollTimeoutId = setTimeout(
          runSmartDeltaPoll,
          cloudRealtimeSyncEngine.isSseHealthy()
            ? Math.max(profile.pollIntervalMs, 45000)
            : Math.max(Math.min(profile.pollIntervalMs, 15000), 12000)
        );
      }
    });

    const handleOnline = async () => {
      setIsOnline(true);
      try {
        await networkAdaptiveEngine.retryFailedMutations();
        await networkAdaptiveEngine.drainQueue();
      } catch {}
      setPendingMutationCount(networkAdaptiveEngine.getPendingQueueCount());
      setFailedMutationCount(networkAdaptiveEngine.getFailedQueueCount());
      refreshState(true, false, true);
      showToast('Status Koneksi Online', 'Koneksi pulih! Data lokal otomatis disinkronkan ke cloud server.', 'success');
      const liveUsr = currentUserRef.current;
      if (liveUsr) {
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const curMod = selectedModuleRef.current || 'sumatif';
        const curVw = currentViewRef.current || 'dashboard';
        const cur = stateRef.current;
        const curAct = getActivityDescription(curVw, liveUsr.activeAssessmentInfo, curMod, liveUsr, cur);

        const nextUser: Teacher = {
          ...liveUsr,
          status: 'online',
          lastActive: nowIso,
          lastHeartbeatAt: nowMs,
          activeModule: curMod,
          currentView: curVw,
          currentActivity: curAct,
        };
        setCurrentUserState(nextUser);
        currentUserRef.current = nextUser;

        if (cur && Array.isArray(cur.teachers)) {
          const updatedTeachers = cur.teachers.map((t) =>
            t.id === liveUsr.id ? { ...t, ...nextUser } : t
          );
          const nextState = { ...cur, teachers: updatedTeachers };
          stateRef.current = nextState;
          setState(nextState);
          persistLocalState(nextState);
        }

        publishTeacherPresence({
          teacherId: liveUsr.id,
          status: 'online',
          activeModule: curMod,
          currentView: curVw,
          currentActivity: curAct,
          activeAssessmentId: liveUsr.activeAssessmentId,
          activeAssessmentInfo: liveUsr.activeAssessmentInfo,
          manualOverride: Boolean(liveUsr.manualOverride),
        });
      }
    };

    const handleOffline = () => {
      setIsOnline(false);
      showToast('Status Koneksi Offline', 'Sistem beralih ke Mode Offline. Draf & data tersimpan aman secara lokal di perangkat.', 'warning');
      const liveUsr = currentUserRef.current;
      if (liveUsr) {
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const cur = stateRef.current;
        if (cur && Array.isArray(cur.teachers)) {
          const updatedTeachers = cur.teachers.map((t) =>
            t.id === liveUsr.id
              ? {
                  ...t,
                  status: 'offline' as const,
                  lastActive: nowIso,
                  lastHeartbeatAt: nowMs,
                }
              : t
          );
          const nextState = { ...cur, teachers: updatedTeachers };
          stateRef.current = nextState;
          setState(nextState);
          persistLocalState(nextState);
        }
        syncChannelRef.current?.postMessage({
          type: 'TEACHER_PRESENCE_UPDATED',
          teacherId: liveUsr.id,
          status: 'offline',
          timestamp: nowIso,
        });
      }
    };

    // Refresh when user returns to window/tab or Android/iOS mobile wakes from sleep
    const handleFocus = async () => {
      if (!hydrationStatusRef.current.isHydrated) return;
      if (typeof navigator === 'undefined' || navigator.onLine) {
        if (networkAdaptiveEngine.getPendingQueueCount() > 0) {
          await networkAdaptiveEngine.drainQueue().catch(() => {});
        }
        refreshState(true, false, true);
      }

      const liveUsr = currentUserRef.current;
      if (
        liveUsr &&
        liveUsr.status !== 'offline' &&
        (typeof document === 'undefined' || document.visibilityState === 'visible') &&
        (typeof navigator === 'undefined' || navigator.onLine)
      ) {
        const curMod = selectedModuleRef.current || 'sumatif';
        const curVw = currentViewRef.current || 'dashboard';
        const cur = stateRef.current;
        const curAct = getActivityDescription(curVw, liveUsr.activeAssessmentInfo, curMod, liveUsr, cur);
        publishTeacherPresence({
          teacherId: liveUsr.id,
          status: 'online',
          activeModule: curMod,
          currentView: curVw,
          currentActivity: curAct,
          activeAssessmentId: liveUsr.activeAssessmentId,
          activeAssessmentInfo: liveUsr.activeAssessmentInfo,
          manualOverride: Boolean(liveUsr.manualOverride),
        });
      }
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        handleFocus();
      } else if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        handleTeardown();
      }
    };

    // Zero-delay teardown detection when closing browser / switching tab: persist locally & send delta-only Outbox beacon
    const handleTeardown = () => {
      try {
        if (!hydrationStatusRef.current.isHydrated) return;
        const cur = stateRef.current;
        if (cur) {
          persistLocalState(cur);
          const batchPayload = networkAdaptiveEngine.buildBeaconBatchPayload();
          if (
            batchPayload &&
            typeof navigator !== 'undefined' &&
            navigator.onLine &&
            navigator.sendBeacon
          ) {
            const blob = new Blob([JSON.stringify(batchPayload)], { type: 'application/json' });
            navigator.sendBeacon('/api/state/batch-patch', blob);
          }
        }
        const liveUsr = currentUserRef.current;
        if (liveUsr && liveUsr.id && !liveUsr.manualOverride) {
          const remainingTabs = releaseTabLease(liveUsr.id, false);
          if (remainingTabs === 0) {
            publishTeacherPresence(
              {
                teacherId: liveUsr.id,
                status: 'offline',
                manualOverride: false,
              },
              { useBeaconOnly: true }
            );
          }
        }
      } catch (e) {}
    };

    // Announce current user immediately on initial mount / F5 reload if session already restored
    const bootUser = currentUserRef.current;
    if (bootUser && bootUser.status !== 'offline' && (typeof navigator === 'undefined' || navigator.onLine)) {
      const bootMod = selectedModuleRef.current || 'sumatif';
      const bootVw = currentViewRef.current || 'dashboard';
      const bootAct = getActivityDescription(bootVw, bootUser.activeAssessmentInfo, bootMod, bootUser, stateRef.current);
      publishTeacherPresence({
        teacherId: bootUser.id,
        status: 'online',
        activeModule: bootMod,
        currentView: bootVw,
        currentActivity: bootAct,
        activeAssessmentId: bootUser.activeAssessmentId,
        activeAssessmentInfo: bootUser.activeAssessmentInfo,
        manualOverride: Boolean(bootUser.manualOverride),
      });
    }

    // Periodic Real-Time Presence Heartbeat (Every 10s to teacher_presence store + backend + stale 35s sweep)
    const presenceHeartbeat = setInterval(() => {
      const curUser = currentUserRef.current;
      const cur = stateRef.current;
      if (!cur || !Array.isArray(cur.teachers)) return;

      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      const isNavOnline = typeof navigator === 'undefined' || navigator.onLine;
      let stateChanged = false;

      const updatedTeachers = cur.teachers.map((t) => {
        // 1. Refresh active session for the local logged-in user (respect explicit offline or network offline!)
        if (curUser && t.id === curUser.id) {
          if (curUser.status === 'offline' || !isNavOnline) {
            if (t.status !== 'offline') {
              stateChanged = true;
              return { ...t, status: 'offline' as const, lastActive: nowIso, lastHeartbeatAt: now };
            }
            return t;
          }
          const curMod = selectedModuleRef.current || 'sumatif';
          const curVw = currentViewRef.current || 'dashboard';
          const curAct = getActivityDescription(curVw, t.activeAssessmentInfo, curMod, curUser, cur);
          return {
            ...t,
            status: 'online' as const,
            lastActive: nowIso,
            lastHeartbeatAt: now,
            activeModule: curMod,
            currentView: curVw,
            currentActivity: curAct,
          };
        }

        // 2. Clear stale online status for remote accounts inactive for > 35 seconds (unless manualOverride)
        if (t.status === 'online' && !t.manualOverride) {
          const lastHb =
            typeof t.lastHeartbeatAt === 'number' && t.lastHeartbeatAt > 0
              ? t.lastHeartbeatAt
              : t.lastActive
              ? new Date(t.lastActive).getTime()
              : 0;
          if (!lastHb || now - lastHb > PRESENCE_STALE_MS) {
            stateChanged = true;
            return {
              ...t,
              status: 'offline' as const,
              activeModule: undefined,
              currentView: undefined,
              currentActivity: undefined,
            };
          }
        }
        return t;
      });

      if (stateChanged) {
        const newState = { ...cur, teachers: updatedTeachers };
        stateRef.current = newState;
        setState(newState);
        persistLocalState(newState);
      }

      if (
        curUser &&
        curUser.status !== 'offline' &&
        isNavOnline &&
        (typeof document === 'undefined' || document.visibilityState === 'visible')
      ) {
        const curMod = selectedModuleRef.current || 'sumatif';
        const curVw = currentViewRef.current || 'dashboard';
        const curAct = getActivityDescription(curVw, curUser.activeAssessmentInfo, curMod, curUser, cur);
        publishTeacherPresence({
          teacherId: curUser.id,
          status: 'online',
          activeModule: curMod,
          currentView: curVw,
          currentActivity: curAct,
          activeAssessmentId: curUser.activeAssessmentId,
          activeAssessmentInfo: curUser.activeAssessmentInfo,
          manualOverride: Boolean(curUser.manualOverride),
        });
      }
    }, PRESENCE_HEARTBEAT_INTERVAL_MS);

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('simantri:state-updated', handleCustomStateUpdated);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('pageshow', handleFocus);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('beforeunload', handleTeardown);
    window.addEventListener('pagehide', handleTeardown);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Real-Time Per-Account Presence Subscription (Sub-200ms zero-delay updates across all devices)
    const applyLivePresenceMap = (records: Record<string, TeacherPresenceRecord>) => {
      if (!isMounted) return;
      presenceMapRef.current = { ...presenceMapRef.current, ...records };
      const cur = stateRef.current;
      if (!cur || !Array.isArray(cur.teachers)) return;

      const mergedTeachers = mergeTeachersWithPresence(cur.teachers);
      const nextState = { ...cur, teachers: mergedTeachers };
      stateRef.current = nextState;
      setState(nextState);
      persistLocalState(nextState);

      const curUsr = currentUserRef.current;
      if (curUsr) {
        const updatedSelf = mergedTeachers.find((t) => t.id === curUsr.id);
        if (updatedSelf && (updatedSelf.status !== curUsr.status || updatedSelf.currentActivity !== curUsr.currentActivity)) {
          setCurrentUserState(updatedSelf);
          currentUserRef.current = updatedSelf;
        }
      }
    };

    const unsubPresenceEngine = subscribeAllTeacherPresence(applyLivePresenceMap);

    // Seed initial presence from server endpoint too for Express-only / local networks
    if (typeof navigator === 'undefined' || navigator.onLine) {
      fetch(`/api/teachers/presence?_t=${Date.now()}`, { cache: 'no-store', headers: { Accept: 'application/json' } })
        .then((r) => safeParseJsonResponse(r, 'kehadiran'))
        .then((parsed) => {
          const json = parsed.data;
          if (parsed.ok && json?.success && json.records && typeof json.records === 'object') {
            applyLivePresenceMap(json.records);
          }
        })
        .catch(() => {});
    }

    // Universal Real-Time Engine Subscribers (Cross-Tab & Cloud Delta Streams with Outbox Ownership & Field-Level LWW)
    const applyIncomingSyncEvent = async (event: any) => {
      if (!hydrationStatusRef.current.isHydrated) return;
      const cur = stateRef.current;
      if (!cur || !event.payload) return;
      const { slice, entityId, data, delta } = event.payload;
      if (data === undefined && delta === undefined) return;
      if (data && typeof data === 'object' && (data as any).signalOnly) {
        refreshState(true, false, true);
        return;
      }

      // Strict Outbox Ownership Guard: remote event MUST NOT overwrite pending local offline mutations
      if (event.source !== 'tab' && networkAdaptiveEngine.hasPendingForSlice(slice, entityId)) {
        return;
      }

      if (slice === 'all') {
        const protection = await getActiveOutboxProtection();
        const safeIncoming = mergeRemoteStateWithOutboxProtection(cur, data as AppState, protection);
        const normalized = normalizeStateSubjects(
          migrateLegacyStateTimestamps({
            ...safeIncoming,
            teachers: mergeTeachersWithPresence(safeIncoming?.teachers || cur.teachers || []),
          })
        );
        stateRef.current = normalized;
        setState(normalized);
        persistLocalState(normalized);
      } else {
        const prevPeriodYear = cur.schoolInfo?.tahunAjaranAktif;
        const prevPeriodSem = cur.schoolInfo?.semesterAktif;
        const mergedSlice = applyDeltaToSlice(
          (cur as any)[slice],
          delta,
          data,
          event.metadata
        );
        let nextSliceData =
          slice === 'teachers' && Array.isArray(mergedSlice)
            ? mergeTeachersWithPresence(mergedSlice)
            : mergedSlice;

        // Server-wins guard for active academic period so clock skew can never block period switches
        if (slice === 'schoolInfo' && nextSliceData && typeof nextSliceData === 'object') {
          const remoteFields =
            delta?.changedFields || (data && typeof data === 'object' ? data : null);
          const incomingYear = remoteFields?.tahunAjaranAktif;
          const incomingSem = remoteFields?.semesterAktif;
          const remoteVer = Number(event.metadata?.version) || 0;
          const localVer = Number(cur.version) || 0;
          if (remoteVer >= localVer || event.source === 'cloud') {
            if (typeof incomingYear === 'string' && incomingYear.trim()) {
              nextSliceData = {
                ...nextSliceData,
                tahunAjaranAktif: incomingYear.trim().replace(/\s*[-\/]\s*/g, '/'),
              };
            }
            if (typeof incomingSem === 'string' && incomingSem.trim()) {
              const low = incomingSem.trim().toLowerCase();
              nextSliceData = {
                ...nextSliceData,
                semesterAktif: low.includes('genap') || low === '2' ? 'Genap' : 'Ganjil',
              };
            }
          }
        }

        const nextState = normalizeStateSubjects(
          migrateLegacyStateTimestamps({
            ...cur,
            [slice]: nextSliceData,
            version: Math.max(cur.version || 1, Number(event.metadata?.version) || 1),
            lastUpdated: event.metadata?.updatedAt || new Date().toISOString(),
          })
        );
        stateRef.current = nextState;
        setState(nextState);
        persistLocalState(nextState);

        if (
          slice === 'schoolInfo' &&
          typeof window !== 'undefined' &&
          (nextState.schoolInfo?.tahunAjaranAktif !== prevPeriodYear ||
            nextState.schoolInfo?.semesterAktif !== prevPeriodSem)
        ) {
          window.dispatchEvent(
            new CustomEvent('simantri:period-changed', {
              detail: {
                tahunAjaranAktif: nextState.schoolInfo?.tahunAjaranAktif,
                semesterAktif: nextState.schoolInfo?.semesterAktif,
                source: event.source || 'cloud',
              },
            })
          );
        }

        // Keep active logged-in profile synced immediately & invalidate if credentials/status changed
        if (slice === 'teachers' && Array.isArray(nextSliceData)) {
          reconcileActiveSessionWithCloudTeachers(nextSliceData, { fromCloud: event.source !== 'local' });
        }
      }
    };

    const unsubCrossTabEngine = crossTabSyncEngine.subscribe(applyIncomingSyncEvent);
    const unsubCloudEngine = cloudRealtimeSyncEngine.subscribe(applyIncomingSyncEvent);

    return () => {
      isMounted = false;
      if (pollTimeoutId) clearTimeout(pollTimeoutId);
      clearInterval(presenceHeartbeat);
      unsubPresenceStream();
      unsubNetwork();
      unsubPresenceEngine();
      unsubCrossTabEngine();
      unsubCloudEngine();
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('simantri:state-updated', handleCustomStateUpdated);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('pageshow', handleFocus);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('beforeunload', handleTeardown);
      window.removeEventListener('pagehide', handleTeardown);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      syncChannelRef.current?.close();
      simantriChannel?.close();
      realtimeSyncChannel?.close();
    };
  }, [refreshState, syncStateToServer, showToast, reloadFromLocalStorage, mergeTeachersWithPresence]);

  const updateSchoolInfo = async (info: Partial<SchoolInfo>): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const sanitizeYear = (val?: string) =>
      typeof val === 'string' ? val.trim().replace(/\s*[-\/]\s*/g, '/') : undefined;
    const sanitizeSemester = (val?: string): 'Ganjil' | 'Genap' | undefined => {
      if (typeof val !== 'string') return undefined;
      const low = val.trim().toLowerCase();
      if (!low) return undefined;
      return low.includes('genap') || low === '2' ? 'Genap' : 'Ganjil';
    };

    const sanitizedInfo: Partial<SchoolInfo> = {};
    for (const key of Object.keys(info) as Array<keyof SchoolInfo>) {
      const rawVal = info[key];
      if (rawVal === undefined) continue;
      if (typeof rawVal === 'number' && !Number.isFinite(rawVal)) continue;
      if (key === 'tahunAjaranAktif') {
        const cleaned = sanitizeYear(rawVal as string);
        if (cleaned) sanitizedInfo.tahunAjaranAktif = cleaned;
      } else if (key === 'semesterAktif') {
        const cleaned = sanitizeSemester(rawVal as string);
        if (cleaned) sanitizedInfo.semesterAktif = cleaned;
      } else {
        (sanitizedInfo as any)[key] = rawVal;
      }
    }

    if (sanitizedInfo.litnumModuleSettings) {
      sanitizedInfo.litnumModuleSettings = {
        ...(cur.schoolInfo.litnumModuleSettings || {}),
        ...sanitizedInfo.litnumModuleSettings,
      };
    }

    const oldYear = sanitizeYear(cur.schoolInfo.tahunAjaranAktif) || cur.schoolInfo.tahunAjaranAktif;
    const oldSemester = sanitizeSemester(cur.schoolInfo.semesterAktif) || cur.schoolInfo.semesterAktif;
    const isYearChanging = Boolean(sanitizedInfo.tahunAjaranAktif && sanitizedInfo.tahunAjaranAktif !== oldYear);
    const isSemesterChanging = Boolean(sanitizedInfo.semesterAktif && sanitizedInfo.semesterAktif !== oldSemester);
    const isPeriodChanging = isYearChanging || isSemesterChanging;

    // Build compact field-level delta so changing year/semester sends <1 KB and never overwrites unrelated fields
    const changedFields: Record<string, any> = {};
    for (const key of Object.keys(sanitizedInfo) as Array<keyof SchoolInfo>) {
      if (key === '_fieldTimestamps' as any || key === '_lastTxId' as any) continue;
      const nextVal = (sanitizedInfo as any)[key];
      const prevVal = (cur.schoolInfo as any)[key];
      if (JSON.stringify(prevVal) !== JSON.stringify(nextVal)) {
        changedFields[key] = nextVal;
      }
    }

    if (Object.keys(changedFields).length === 0) {
      return true;
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const myDeviceId = crossTabSyncEngine.getDeviceId();
    const myTabId = crossTabSyncEngine.getTabId();
    const txId = generateTxId(myDeviceId);
    const fieldTimestamps: Record<string, number> = {};
    Object.keys(changedFields).forEach((k) => {
      fieldTimestamps[k] = nowMs;
    });

    const newSchoolInfo: SchoolInfo = {
      ...cur.schoolInfo,
      ...changedFields,
    };

    const nextLocalVer = (Number(cur.version) || 1) + 1;
    const optimisticState: AppState = {
      ...cur,
      version: nextLocalVer,
      lastUpdated: nowIso,
      schoolInfo: newSchoolInfo,
    };

    // Apply immediately in local state so Admin sees crisp response while awaiting cloud ack
    stateRef.current = optimisticState;
    setState(optimisticState);
    persistLocalState(optimisticState);

    const deltaPayload = {
      mode: 'delta' as const,
      changedFields,
    };

    const syncEvt = {
      metadata: {
        id: txId,
        txId,
        updatedAt: nowIso,
        updatedAtMs: nowMs,
        timestamp: nowMs,
        deviceId: myDeviceId,
        tabId: myTabId,
        version: nextLocalVer,
        fieldTimestamps,
      },
      payload: {
        slice: 'schoolInfo',
        action: 'PATCH' as const,
        data: changedFields,
        delta: deltaPayload,
      },
      source: 'local' as const,
    };

    // Strict Server Ack via direct compact POST /api/state/patch (never blocked by heavy archives[])
    setIsSyncing(true);
    isSyncingRef.current = true;
    let cloudCommitted = false;
    let committedVersion = nextLocalVer;
    let committedMs = nowMs;
    let committedIso = nowIso;
    let cloudErrorMsg = '';

    try {
      const res = await fetch('/api/state/patch', {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          Pragma: 'no-cache',
        },
        body: JSON.stringify({
          slice: 'schoolInfo',
          action: 'PATCH',
          data: changedFields,
          delta: deltaPayload,
          txId,
          deviceId: myDeviceId,
          tabId: myTabId,
          fieldTimestamps,
          metadata: syncEvt.metadata,
        }),
      });

      const parsed = await safeParseJsonResponse(res, 'menyimpan pengaturan sekolah');
      if (res.ok && parsed.ok && parsed.data?.success !== false) {
        cloudCommitted = true;
        committedVersion = Number(parsed.data?.version) || nextLocalVer;
        committedMs = Number(parsed.data?.updatedAtMs) || nowMs;
        committedIso = parsed.data?.lastUpdated || nowIso;
        cloudRealtimeSyncEngine.updateSyncCursor(
          committedMs,
          committedVersion,
          res.headers.get('ETag') || parsed.data?.etag
        );
      } else {
        cloudErrorMsg =
          parsed.data?.message ||
          parsed.data?.error ||
          parsed.error ||
          `Server merespons HTTP ${res.status}`;
      }
    } catch (err: any) {
      cloudErrorMsg = err?.message || 'Koneksi ke server pusat terputus.';
    } finally {
      setIsSyncing(false);
      isSyncingRef.current = false;
    }

    const finalState: AppState = {
      ...optimisticState,
      version: Math.max(optimisticState.version || 1, committedVersion),
      lastUpdated: committedIso,
      schoolInfo: {
        ...newSchoolInfo,
        ...({
          updatedAtMs: committedMs,
          _lastTxId: txId,
          _fieldTimestamps: {
            ...((cur.schoolInfo as any)?._fieldTimestamps || {}),
            ...Object.fromEntries(Object.keys(changedFields).map((k) => [k, committedMs])),
          },
        } as any),
      },
    };
    stateRef.current = finalState;
    setState(finalState);
    persistLocalState(finalState);

    // Broadcast to all tabs & modules immediately
    const finalEvt = {
      ...syncEvt,
      metadata: {
        ...syncEvt.metadata,
        updatedAt: committedIso,
        updatedAtMs: committedMs,
        timestamp: committedMs,
        version: finalState.version || committedVersion,
      },
    };
    try {
      crossTabSyncEngine.broadcast(finalEvt);
    } catch {}
    syncChannelRef.current?.postMessage({
      type: 'STATE_UPDATED',
      slice: 'schoolInfo',
      version: finalState.version,
      lastUpdated: committedIso,
      timestamp: committedMs,
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('simantri:state-updated', {
          detail: { version: finalState.version, slice: 'schoolInfo', lastUpdated: committedIso },
        })
      );
      if (isPeriodChanging) {
        window.dispatchEvent(
          new CustomEvent('simantri:period-changed', {
            detail: {
              tahunAjaranAktif: finalState.schoolInfo.tahunAjaranAktif,
              semesterAktif: finalState.schoolInfo.semesterAktif,
              source: 'admin_local',
            },
          })
        );
      }
    }

    if (!cloudCommitted) {
      // Queue compact schoolInfo delta in persistent IndexedDB outbox for guaranteed retry
      try {
        await networkAdaptiveEngine.enqueueMutation(finalEvt, 'CRITICAL', { immediate: true });
        setPendingMutationCount(networkAdaptiveEngine.getPendingQueueCount());
      } catch {}
      showToast(
        'Belum Terkirim ke Server Pusat',
        `${cloudErrorMsg} Perubahan tahun ajaran/semester masuk antrean otomatis & akan dikirim ulang saat koneksi pulih.`,
        'warning'
      );
      return false;
    }

    const timeNow = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    setLastSyncTime(timeNow);
    safeSetItem('smantri_last_synced_time', timeNow);
    safeRemoveItem('smantri_pending_sync');

    showToast(
      isPeriodChanging ? 'Periode Aktif Diperbarui' : 'Profil Diperbarui',
      isPeriodChanging
        ? `Tahun Ajaran ${finalState.schoolInfo.tahunAjaranAktif} • Semester ${finalState.schoolInfo.semesterAktif} berhasil tersimpan di server pusat & otomatis aktif di semua perangkat.`
        : 'Data sekolah berhasil disimpan ke server pusat & disinkronkan ke semua perangkat.',
      'success'
    );

    // Archive previous period asynchronously & separately so massive archive snapshots never block schoolInfo sync
    if (isPeriodChanging) {
      const existingArchives = finalState.archives ? [...finalState.archives] : [];
      const archiveId = `arch-${oldYear.replace(/[^a-zA-Z0-9]/g, '_')}-${oldSemester.toLowerCase()}`;
      if (!existingArchives.some((a) => a.id === archiveId)) {
        const periodAssessments = (finalState.assessments || []).filter(
          (a) => a.tahunAjaran === oldYear && a.semester === oldSemester
        );
        const newArchive: ArchivedState = {
          id: archiveId,
          tahunAjaran: oldYear,
          semester: oldSemester,
          archivedAt: new Date().toISOString(),
          archivedBy: currentUser?.nama || 'System',
          schoolInfo: { ...cur.schoolInfo },
          assessments: periodAssessments,
          students: [...(finalState.students || [])],
          teachers: [...(finalState.teachers || [])],
          classes: [...(finalState.classes || [])],
          subjects: [...(finalState.subjects || [])],
        };
        const stateWithArchive: AppState = {
          ...finalState,
          version: (finalState.version || 1) + 1,
          archives: [...existingArchives, newArchive],
        };
        showToast(
          'Arsip Otomatis Terbuat',
          `Data periode sebelumnya (${oldYear} - ${oldSemester}) sedang diarsipkan di latar belakang.`,
          'info'
        );
        syncStateToServer(stateWithArchive, false, 'archives').catch(() => {});
      }
    }

    return true;
  };

  const createManualArchive = async (): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const year = cur.schoolInfo.tahunAjaranAktif;
    const semester = cur.schoolInfo.semesterAktif;
    const archiveId = `arch-${year.replace(/[^a-zA-Z0-9]/g, '_')}-${semester.toLowerCase()}-${Date.now()}`;

    const periodAssessments = (cur.assessments || []).filter(
      (a) => a.tahunAjaran === year && a.semester === semester
    );

    const newArchive: ArchivedState = {
      id: archiveId,
      tahunAjaran: year,
      semester,
      archivedAt: new Date().toISOString(),
      archivedBy: currentUser?.nama || 'System',
      schoolInfo: { ...cur.schoolInfo },
      assessments: periodAssessments,
      students: [...(cur.students || [])],
      teachers: [...(cur.teachers || [])],
      classes: [...(cur.classes || [])],
      subjects: [...(cur.subjects || [])],
    };

    const updatedArchives = cur.archives ? [...cur.archives] : [];
    updatedArchives.push(newArchive);

    const newState = {
      ...cur,
      version: (cur.version || 1) + 1,
      archives: updatedArchives,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Arsip Manual Berhasil', `Data untuk Tahun Ajaran ${year} - ${semester} berhasil diarsipkan secara manual.`, 'success');
    syncStateToServer(newState);
    return true;
  };

  const deleteArchive = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const updatedArchives = (cur.archives || []).filter((a) => a.id !== id);
    const newState = {
      ...cur,
      version: (cur.version || 1) + 1,
      archives: updatedArchives,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Arsip Dihapus', 'Data arsip terpilih berhasil dihapus dari sistem.', 'info');
    syncStateToServer(newState);
    return true;
  };

  const saveTeacher = async (teacher: Partial<Teacher>): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    // Clean, deduplicate and normalize teacher's subjects against official master subjects
    const cleanSubjects = normalizeTeacherSubjectList(
      teacher.mataPelajaran,
      cur.subjects || []
    );

    const previousState = cur;
    let updatedTeachers = [...(cur.teachers || [])];
    let updatedTargetTeacher: Teacher;

    const cleanNip = String(teacher.nip ?? '').trim();
    const cleanNama = String(teacher.nama ?? '').trim().toLowerCase();
    const cleanUser = String(teacher.username ?? '').trim().toLowerCase();

    const existingIdx = updatedTeachers.findIndex((t) => {
      if (teacher.id && t.id === teacher.id) return true;
      if (!teacher.id && cleanUser && String(t.username ?? '').trim().toLowerCase() === cleanUser) return true;
      if (!teacher.id && cleanNip && cleanNip !== '-' && String(t.nip ?? '').trim() === cleanNip) return true;
      if (!teacher.id && cleanNama && String(t.nama ?? '').trim().toLowerCase() === cleanNama) return true;
      return false;
    });

    if (existingIdx >= 0) {
      const existingRec = updatedTeachers[existingIdx];
      const existingPhoto = existingRec.fotoUrl;
      const photoUpdated = Boolean(teacher.fotoUrl && teacher.fotoUrl !== existingPhoto);
      const mergedRaw = {
        ...existingRec,
        ...teacher,
        id: existingRec.id,
        mataPelajaran: cleanSubjects,
        fotoUpdatedAt: photoUpdated
          ? (teacher.fotoUpdatedAt || nowMs)
          : (teacher.fotoUpdatedAt ?? existingRec.fotoUpdatedAt),
      };
      updatedTargetTeacher = normalizeTeacherRecord(mergedRaw, { bumpTimestamp: true, nowMs });
      updatedTeachers[existingIdx] = updatedTargetTeacher;
    } else {
      const fallbackUser = cleanUser || (teacher.nama ? String(teacher.nama).trim().toLowerCase().replace(/[^a-z0-9]/g, '_') : 'guru_baru');
      const rawNew = {
        ...teacher,
        id: teacher.id || `tch-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
        username: fallbackUser,
        password: String(teacher.password ?? '123456').trim() || '123456',
        nama: String(teacher.nama ?? 'Guru Baru').trim() || 'Guru Baru',
        nip: cleanNip,
        mataPelajaran:
          cleanSubjects.length > 0
            ? cleanSubjects
            : (cur.subjects && cur.subjects.length > 0)
            ? [cur.subjects[0].nama]
            : ['Bahasa Indonesia'],
        role: teacher.role || 'guru',
        status: teacher.status || 'offline',
        statusAktif: teacher.statusAktif ?? (teacher as any).isActive ?? true,
        fotoUrl: teacher.fotoUrl || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
        fotoUpdatedAt: teacher.fotoUpdatedAt || nowMs,
      };
      updatedTargetTeacher = normalizeTeacherRecord(rawNew, { bumpTimestamp: true, nowMs });
      updatedTeachers.push(updatedTargetTeacher);
    }

    // Confirm real cloud write BEFORE declaring success (Single Source of Truth)
    const isDeviceOnline = typeof navigator === 'undefined' || navigator.onLine;
    if (isDeviceOnline) {
      try {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 15000);
        const res = await fetch('/api/teachers/save', {
          method: 'POST',
          cache: 'no-store',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            Pragma: 'no-cache',
          },
          body: JSON.stringify(updatedTargetTeacher),
        });
        clearTimeout(tid);
        const json = await res.json().catch(() => null);

        if (!res.ok || !json || !json.success) {
          const errMsg = json?.message || `Server cloud merespons HTTP ${res.status}. Perubahan belum tersimpan.`;
          showToast('Gagal Menyimpan ke Cloud', errMsg, 'error');
          return false;
        }

        if (json.teacher && typeof json.teacher === 'object') {
          updatedTargetTeacher = normalizeTeacherRecord(json.teacher, { bumpTimestamp: false });
        }
        if (Array.isArray(json.teachers)) {
          updatedTeachers = json.teachers.map((t: any) => normalizeTeacherRecord(t, { bumpTimestamp: false }));
        }
      } catch (err: any) {
        console.warn('[saveTeacher] Cloud save failed:', err?.message || err);
        showToast(
          'Gagal Terhubung ke Cloud',
          'Perubahan akun guru tidak dapat disimpan ke database cloud. Periksa koneksi internet lalu coba lagi.',
          'error'
        );
        return false;
      }
    }

    // Two-way synchronization with official subjects & state normalization
    const interimState: AppState = {
      ...cur,
      teachers: updatedTeachers,
      deletedIds: (cur.deletedIds || []).filter((d) => d !== updatedTargetTeacher.id),
    };
    const cleanState = normalizeStateSubjects(interimState);
    const newState = { ...cleanState, version: (previousState.version || 1) + 1, lastUpdated: nowIso };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);

    if (updatedTargetTeacher.fotoUrl) {
      setCachedTeacherPhoto(updatedTargetTeacher.id, updatedTargetTeacher.fotoUrl);
    }

    if (currentUserRef.current && currentUserRef.current.id === updatedTargetTeacher.id) {
      const latestUser = newState.teachers.find((t) => t.id === updatedTargetTeacher.id) || updatedTargetTeacher;
      const normalizedSelf = normalizeTeacherRecord(latestUser);
      setCurrentUserState(normalizedSelf);
      currentUserRef.current = normalizedSelf;
      sessionFingerprintRef.current = getCredentialFingerprint(normalizedSelf);
      persistAuthenticatedSession(normalizedSelf);
    }

    const profileBroadcastPayload = {
      type: 'TEACHER_PROFILE_UPDATED',
      teacherId: updatedTargetTeacher.id,
      fotoUrl: updatedTargetTeacher.fotoUrl,
      fotoUpdatedAt: updatedTargetTeacher.fotoUpdatedAt || nowMs,
      teacher: updatedTargetTeacher,
      version: newState.version,
      lastUpdated: newState.lastUpdated,
      timestamp: nowMs,
    };

    try {
      const bc = new BroadcastChannel('simantri_sync');
      bc.postMessage(profileBroadcastPayload);
      bc.close();
    } catch {}

    try {
      const rtBc = new BroadcastChannel('simantri_realtime_sync');
      rtBc.postMessage(profileBroadcastPayload);
      rtBc.close();
    } catch {}

    syncChannelRef.current?.postMessage(profileBroadcastPayload);

    if (!isDeviceOnline) {
      // Queue in persistent outbox when truly offline
      await syncStateToServer(newState, true, 'teachers');
      showToast(
        'Disimpan Lokal (Offline)',
        `Data ${updatedTargetTeacher.nama} tersimpan di antrean offline dan akan otomatis tersinkron ke cloud saat online.`,
        'info'
      );
      return true;
    }

    cloudRealtimeSyncEngine.updateSyncCursor(nowMs, newState.version);
    const timeNow = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    setLastSyncTime(timeNow);
    safeSetItem('smantri_last_synced_time', timeNow);
    showToast(
      'Berhasil Disimpan',
      `Data akun guru ${updatedTargetTeacher.nama} telah tersimpan & tersinkron ke database cloud.`,
      'success'
    );
    return true;
  };

  const saveTeachersBatch = async (teachersBatch: Partial<Teacher>[]): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !teachersBatch || teachersBatch.length === 0) return false;

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let updatedTeachers = [...(cur.teachers || [])];

    teachersBatch.forEach((tInput) => {
      const cleanSubjects = normalizeTeacherSubjectList(
        tInput.mataPelajaran,
        cur.subjects || []
      );
      const cleanNip = String(tInput.nip ?? '').trim();
      const cleanNama = String(tInput.nama ?? '').trim().toLowerCase();
      const cleanUser = String(tInput.username ?? '').trim().toLowerCase();

      const idx = updatedTeachers.findIndex((t) => {
        if (tInput.id && t.id === tInput.id) return true;
        if (!tInput.id && cleanUser && String(t.username ?? '').trim().toLowerCase() === cleanUser) return true;
        if (!tInput.id && cleanNip && cleanNip !== '-' && String(t.nip ?? '').trim() === cleanNip) return true;
        if (!tInput.id && cleanNama && String(t.nama ?? '').trim().toLowerCase() === cleanNama) return true;
        return false;
      });

      if (idx >= 0) {
        const existingRec = updatedTeachers[idx];
        const existingPhoto = existingRec.fotoUrl;
        const photoUpdated = Boolean(tInput.fotoUrl && tInput.fotoUrl !== existingPhoto);
        const mergedRaw = {
          ...existingRec,
          ...tInput,
          id: existingRec.id,
          mataPelajaran: cleanSubjects,
          fotoUpdatedAt: photoUpdated
            ? (tInput.fotoUpdatedAt || nowMs)
            : (tInput.fotoUpdatedAt ?? existingRec.fotoUpdatedAt),
        };
        updatedTeachers[idx] = normalizeTeacherRecord(mergedRaw, { bumpTimestamp: true, nowMs });
      } else {
        const fallbackUser = cleanUser || (tInput.nama ? String(tInput.nama).trim().toLowerCase().replace(/[^a-z0-9]/g, '_') : 'guru_baru');
        const newTeacher = normalizeTeacherRecord(
          {
            ...tInput,
            id: tInput.id || `tch-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
            username: fallbackUser,
            password: String(tInput.password ?? '123456').trim() || '123456',
            nama: String(tInput.nama ?? 'Guru Baru').trim() || 'Guru Baru',
            nip: cleanNip,
            mataPelajaran:
              cleanSubjects.length > 0
                ? cleanSubjects
                : (cur.subjects && cur.subjects.length > 0)
                ? [cur.subjects[0].nama]
                : ['Bahasa Indonesia'],
            role: tInput.role || 'guru',
            status: tInput.status || 'offline',
            statusAktif: tInput.statusAktif ?? (tInput as any).isActive ?? true,
            fotoUrl: tInput.fotoUrl || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
            fotoUpdatedAt: tInput.fotoUpdatedAt || nowMs,
          },
          { bumpTimestamp: true, nowMs }
        );
        updatedTeachers.push(newTeacher);
      }
    });

    const isDeviceOnline = typeof navigator === 'undefined' || navigator.onLine;
    if (isDeviceOnline) {
      try {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 20000);
        const res = await fetch('/api/state/patch', {
          method: 'POST',
          cache: 'no-store',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            Pragma: 'no-cache',
          },
          body: JSON.stringify({
            slice: 'teachers',
            action: 'PATCH',
            data: updatedTeachers,
            metadata: {
              updatedAtMs: nowMs,
              timestamp: nowMs,
              txId: generateTxId(crossTabSyncEngine.getDeviceId()),
              deviceId: crossTabSyncEngine.getDeviceId(),
              tabId: crossTabSyncEngine.getTabId(),
            },
          }),
        });
        clearTimeout(tid);
        const json = await res.json().catch(() => null);
        if (!res.ok || !json || !json.success) {
          showToast(
            'Gagal Menyimpan Massal ke Cloud',
            json?.message || `Server cloud merespons HTTP ${res.status}.`,
            'error'
          );
          return false;
        }
      } catch (err: any) {
        console.warn('[saveTeachersBatch] Cloud save failed:', err?.message || err);
        showToast(
          'Gagal Terhubung ke Cloud',
          'Perubahan massal guru belum tersimpan ke cloud. Periksa koneksi internet Anda.',
          'error'
        );
        return false;
      }
    }

    const interimState: AppState = {
      ...cur,
      teachers: updatedTeachers,
    };
    const cleanState = normalizeStateSubjects(interimState);
    const newState = { ...cleanState, version: (cur.version || 1) + 1, lastUpdated: nowIso };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);

    updatedTeachers.forEach((t) => {
      if (t.fotoUrl) setCachedTeacherPhoto(t.id, t.fotoUrl);
    });

    if (currentUserRef.current) {
      const latestUser = newState.teachers.find((t) => t.id === currentUserRef.current!.id);
      if (latestUser) {
        const normalizedSelf = normalizeTeacherRecord(latestUser);
        setCurrentUserState(normalizedSelf);
        currentUserRef.current = normalizedSelf;
        sessionFingerprintRef.current = getCredentialFingerprint(normalizedSelf);
        persistAuthenticatedSession(normalizedSelf);
      }
    }

    if (!isDeviceOnline) {
      await syncStateToServer(newState, true, 'teachers');
      showToast(
        'Disimpan Lokal (Offline)',
        `${teachersBatch.length} akun guru masuk antrean sinkronisasi offline.`,
        'info'
      );
      return true;
    }

    cloudRealtimeSyncEngine.updateSyncCursor(nowMs, newState.version);
    const timeNow = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    setLastSyncTime(timeNow);
    safeSetItem('smantri_last_synced_time', timeNow);
    syncChannelRef.current?.postMessage({
      type: 'STATE_UPDATED',
      slice: 'teachers',
      version: newState.version,
      lastUpdated: nowIso,
      timestamp: nowMs,
    });
    showToast(
      'Perubahan Massal Berhasil Disimpan',
      `Berhasil memperbarui & menyinkronkan ${teachersBatch.length} akun guru ke database cloud.`,
      'success'
    );
    return true;
  };

  const deleteTeacher = async (id: string, callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    if (id === 'tch-admin') {
      showToast('Akses Ditolak', 'Akun Administrator utama tidak dapat dihapus.', 'error');
      if (callback) callback(false);
      return false;
    }
    // 1. Optimistic UI update
    const previousState = cur;
    const updatedTeachers = (cur.teachers || []).filter((t) => t.id !== id);
    const updatedDeleted = Array.from(new Set([...(cur.deletedIds || []), id]));
    const newState = { ...cur, version: (cur.version || 1) + 1, teachers: updatedTeachers, deletedIds: updatedDeleted };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    try {
      const executeDeleteWithFallback = async (
        url: string,
        init: RequestInit,
        fallbackSlices: Array<{ slice: string; data?: any; delta?: any }>,
        label: string
      ) => {
        const res = await fetch(url, {
          cache: 'no-store',
          ...init,
          headers: { Accept: 'application/json', ...(init.headers || {}) },
        });
        const parsed = await safeParseJsonResponse(res, label);
        if (parsed.ok && parsed.data?.success) return parsed;
        if (parsed.isHtml || parsed.status === 404 || parsed.status === 405 || parsed.status === 501) {
          let lastResult = parsed;
          for (const f of fallbackSlices) {
            const pRes = await fetch('/api/state/patch', {
              method: 'POST',
              cache: 'no-store',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({
                slice: f.slice,
                ...(f.delta ? { delta: f.delta } : {}),
                ...(f.data !== undefined ? { data: f.data } : {}),
                deviceId: crossTabSyncEngine.getDeviceId(),
                tabId: crossTabSyncEngine.getTabId(),
                updatedAtMs: Date.now(),
              }),
            });
            lastResult = await safeParseJsonResponse(pRes, label);
            if (!lastResult.ok || !lastResult.data?.success) return lastResult;
          }
          return lastResult;
        }
        return parsed;
      };

      const parsed = await executeDeleteWithFallback(
        `/api/teachers/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
        [
          { slice: 'teachers', delta: { mode: 'delta', deletedIds: [id] } },
          { slice: 'meta', data: { deletedIds: updatedDeleted } },
        ],
        'server penghapusan guru'
      );
      const json = parsed.data;
      if (parsed.ok && json && json.success) {
        if (json.data) {
          const cleanData = normalizeStateSubjects(json.data as AppState);
          cleanData.deletedIds = Array.from(new Set([...updatedDeleted, ...(cleanData.deletedIds || [])]));
          stateRef.current = cleanData;
          setState(cleanData);
          persistLocalState(cleanData);
        }
        showToast('Akun Dihapus', json.message || 'Data akun guru berhasil dihapus.', 'info');
        if (callback) callback(true);
        return true;
      } else {
        throw new Error(parsed.error || json?.message || 'Gagal menghapus akun guru di server.');
      }
    } catch (err: any) {
      console.error('[deleteTeacher Error]:', err);
      stateRef.current = previousState;
      setState(previousState);
      persistLocalState(previousState);
      showToast('Gagal Menghapus', err.message || 'Terjadi kesalahan.', 'error');
      if (callback) callback(false);
      return false;
    }
  };

  const deleteTeachersBatch = async (ids: string[], callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !ids || ids.length === 0) return false;
    const previousState = cur;
    const idSet = new Set(ids);
    idSet.delete('tch-admin');

    // 1. Optimistic UI update
    const updatedTeachers = (cur.teachers || []).filter((t) => !idSet.has(t.id));
    const updatedDeleted = Array.from(new Set([...(cur.deletedIds || []), ...Array.from(idSet)]));
    const newState = { ...cur, version: (cur.version || 1) + 1, teachers: updatedTeachers, deletedIds: updatedDeleted };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    try {
      const res = await fetch('/api/teachers/delete-batch', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ids: Array.from(idSet) }),
      });
      let parsed = await safeParseJsonResponse(res, 'server penghapusan batch guru');
      if (parsed.isHtml || parsed.status === 404 || parsed.status === 405 || parsed.status === 501) {
        const pRes = await fetch('/api/state/patch', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            slice: 'teachers',
            delta: { mode: 'delta', deletedIds: Array.from(idSet) },
            deviceId: crossTabSyncEngine.getDeviceId(),
            tabId: crossTabSyncEngine.getTabId(),
            updatedAtMs: Date.now(),
          }),
        });
        parsed = await safeParseJsonResponse(pRes, 'server penghapusan batch guru');
      }
      const json = parsed.data;
      if (parsed.ok && json && json.success) {
        if (json.data) {
          const cleanData = normalizeStateSubjects(json.data as AppState);
          cleanData.deletedIds = Array.from(new Set([...updatedDeleted, ...(cleanData.deletedIds || [])]));
          stateRef.current = cleanData;
          setState(cleanData);
          persistLocalState(cleanData);
        }
        showToast('Akun Guru Dihapus', json.message || `${idSet.size} akun guru berhasil dihapus.`, 'info');
        if (callback) callback(true);
        return true;
      } else {
        throw new Error(parsed.error || json?.message || 'Server gagal menghapus batch guru.');
      }
    } catch (err: any) {
      console.error('[deleteTeachersBatch Error]:', err);
      stateRef.current = previousState;
      setState(previousState);
      persistLocalState(previousState);
      showToast('Gagal Menghapus Batch', err.message || 'Terjadi kesalahan.', 'error');
      if (callback) callback(false);
      return false;
    }
  };

  const saveAssessment = async (assessment: Assessment): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !assessment) return false;
    let updated = [...(cur.assessments || [])];
    const cleanCanonical = (str: string) => (str || '').toLowerCase().replace(/[^a-z0-9]/g, '');

    const idx = updated.findIndex(
      (a) =>
        a.id === assessment.id ||
        (cleanCanonical(a.mataPelajaran) === cleanCanonical(assessment.mataPelajaran) &&
          (cleanCanonical(a.kelas) === cleanCanonical(assessment.kelas) ||
            isClassMatch(a.kelas, assessment.kelas) ||
            isClassMatch(assessment.kelas, a.kelas)) &&
          a.jenis === assessment.jenis &&
          (a.semester || '').toLowerCase() === (assessment.semester || '').toLowerCase() &&
          (a.tahunAjaran || '') === (assessment.tahunAjaran || ''))
    );

    let finalAssessment = { ...assessment };
    if (idx >= 0) {
      const existing = updated[idx];
      finalAssessment.id = existing.id;
      // Do not resurrect removed submissions: use assessment.submissions if provided
      if (!assessment.submissions && existing.submissions) {
        finalAssessment.submissions = existing.submissions;
      }
      updated[idx] = finalAssessment;
    } else {
      finalAssessment.id = finalAssessment.id || `asm-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
      updated.unshift(finalAssessment);
    }

    const interimState = { ...cur, version: (cur.version || 1) + 1, assessments: updated };
    const newState = deduplicateAppState(interimState);
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast('Asesmen Tersimpan', `Modul ${finalAssessment.jenis} (${finalAssessment.mataPelajaran}) berhasil disimpan & tampil di sistem.`, 'success');
    syncStateToServer(newState);
    return true;
  };

  const saveAssessmentsBatch = async (assessments: Assessment[]): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !assessments || assessments.length === 0) return false;
    let updated = [...(cur.assessments || [])];
    const cleanCanonical = (str: string) => (str || '').toLowerCase().replace(/[^a-z0-9]/g, '');

    assessments.forEach((asm) => {
      const idx = updated.findIndex(
        (a) =>
          a.id === asm.id ||
          (cleanCanonical(a.mataPelajaran) === cleanCanonical(asm.mataPelajaran) &&
            cleanCanonical(a.kelas) === cleanCanonical(asm.kelas) &&
            a.jenis === asm.jenis &&
            (a.semester || '').toLowerCase() === (asm.semester || '').toLowerCase() &&
            (a.tahunAjaran || '') === (asm.tahunAjaran || ''))
      );
      if (idx >= 0) {
        updated[idx] = {
          ...updated[idx],
          ...asm,
          id: updated[idx].id,
        };
      } else {
        updated.unshift({
          ...asm,
          id: asm.id || `asm-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
        });
      }
    });

    const interimState = { ...cur, version: (cur.version || 1) + 1, assessments: updated };
    const newState = deduplicateAppState(interimState);
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast('Asesmen Multi-Kelas Tersimpan', `${assessments.length} modul asesmen berhasil dibuat & tampil di Bank Asesmen.`, 'success');
    syncStateToServer(newState);
    return true;
  };

  const deleteAssessment = async (id: string, callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const previousState = cur;

    // 1. Optimistic UI update: Immediately remove from state, add to deletedIds tombstone set, and save to cache
    const updated = (cur.assessments || []).filter((a) => a.id !== id);
    const newDeletedIds = Array.from(new Set([...(cur.deletedIds || []), id]));
    const newState = { ...cur, version: (cur.version || 1) + 1, assessments: updated, deletedIds: newDeletedIds };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    try {
      const res = await fetch(`/api/assessments/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      let parsed = await safeParseJsonResponse(res, 'server penghapusan asesmen');
      if (parsed.isHtml || parsed.status === 404 || parsed.status === 405 || parsed.status === 501) {
        const pRes = await fetch('/api/state/patch', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            slice: 'assessments',
            delta: { mode: 'delta', deletedIds: [id] },
            deviceId: crossTabSyncEngine.getDeviceId(),
            tabId: crossTabSyncEngine.getTabId(),
            updatedAtMs: Date.now(),
          }),
        });
        parsed = await safeParseJsonResponse(pRes, 'server penghapusan asesmen');
      }
      const json = parsed.data;
      if (parsed.ok && json && json.success) {
        if (json.data) {
          const cleanData = normalizeStateSubjects(json.data as AppState);
          cleanData.deletedIds = Array.from(new Set([...newDeletedIds, ...(cleanData.deletedIds || [])]));
          stateRef.current = cleanData;
          setState(cleanData);
          persistLocalState(cleanData);
        }
        showToast('Asesmen Dihapus', json.message || 'Data modul asesmen berhasil dihapus.', 'info');
        if (callback) callback(true);
        return true;
      } else {
        throw new Error(parsed.error || json?.message || 'Server gagal menghapus data asesmen.');
      }
    } catch (err: any) {
      console.error('[deleteAssessment Error]:', err);
      stateRef.current = previousState;
      setState(previousState);
      persistLocalState(previousState);
      showToast('Gagal Menghapus Asesmen', err.message || 'Terjadi kesalahan.', 'error');
      if (callback) callback(false);
      return false;
    }
  };

  const deleteAssessmentsBatch = async (ids: string[], callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !ids || ids.length === 0) return false;
    const previousState = cur;

    const idSet = new Set(ids);
    const updated = (cur.assessments || []).filter((a) => !idSet.has(a.id));
    const newDeletedIds = Array.from(new Set([...(cur.deletedIds || []), ...ids]));
    const newState = { ...cur, version: (cur.version || 1) + 1, assessments: updated, deletedIds: newDeletedIds };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    try {
      const res = await fetch('/api/assessments/delete-batch', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ids }),
      });
      let parsed = await safeParseJsonResponse(res, 'server penghapusan batch asesmen');
      if (parsed.isHtml || parsed.status === 404 || parsed.status === 405 || parsed.status === 501) {
        const pRes = await fetch('/api/state/patch', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            slice: 'assessments',
            delta: { mode: 'delta', deletedIds: ids },
            deviceId: crossTabSyncEngine.getDeviceId(),
            tabId: crossTabSyncEngine.getTabId(),
            updatedAtMs: Date.now(),
          }),
        });
        parsed = await safeParseJsonResponse(pRes, 'server penghapusan batch asesmen');
      }
      const json = parsed.data;
      if (parsed.ok && json && json.success) {
        if (json.data) {
          const cleanData = normalizeStateSubjects(json.data as AppState);
          cleanData.deletedIds = Array.from(new Set([...newDeletedIds, ...(cleanData.deletedIds || [])]));
          stateRef.current = cleanData;
          setState(cleanData);
          persistLocalState(cleanData);
        }
        showToast('Asesmen Dihapus', json.message || `${ids.length} asesmen berhasil dihapus.`, 'info');
        if (callback) callback(true);
        return true;
      } else {
        throw new Error(parsed.error || json?.message || 'Gagal menghapus batch asesmen.');
      }
    } catch (err: any) {
      console.error('[deleteAssessmentsBatch Error]:', err);
      stateRef.current = previousState;
      setState(previousState);
      persistLocalState(previousState);
      showToast('Gagal Menghapus Batch', err.message || 'Terjadi kesalahan.', 'error');
      if (callback) callback(false);
      return false;
    }
  };

  const deleteSubmission = async (
    assessmentId: string,
    submissionKey: string,
    callback?: (success: boolean) => void
  ): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const previousState = cur;

    const targetAsm = (cur.assessments || []).find((a) => a.id === assessmentId);
    if (!targetAsm) return false;

    const filteredSubs = (targetAsm.submissions || []).filter(
      (s) => s.id !== submissionKey && s.studentId !== submissionKey && s.studentName !== submissionKey
    );

    const updatedTargetAsm = { ...targetAsm, submissions: filteredSubs };
    const updatedAssessments = (cur.assessments || []).map((a) =>
      a.id === assessmentId ? updatedTargetAsm : a
    );

    const newState = { ...cur, version: (cur.version || 1) + 1, assessments: updatedAssessments };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    try {
      const res = await fetch(
        `/api/assessments/${encodeURIComponent(assessmentId)}/submissions/${encodeURIComponent(submissionKey)}`,
        { method: 'DELETE', cache: 'no-store', headers: { Accept: 'application/json' } }
      );
      let parsed = await safeParseJsonResponse(res, 'server penghapusan hasil koreksi');
      if (parsed.isHtml || parsed.status === 404 || parsed.status === 405 || parsed.status === 501) {
        const pRes = await fetch('/api/state/patch', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            slice: 'assessments',
            delta: { mode: 'delta', upserts: [updatedTargetAsm] },
            deviceId: crossTabSyncEngine.getDeviceId(),
            tabId: crossTabSyncEngine.getTabId(),
            updatedAtMs: Date.now(),
          }),
        });
        parsed = await safeParseJsonResponse(pRes, 'server penghapusan hasil koreksi');
      }
      const json = parsed.data;
      if (parsed.ok && json && json.success) {
        if (json.data) {
          const cleanData = normalizeStateSubjects(json.data as AppState);
          stateRef.current = cleanData;
          setState(cleanData);
          persistLocalState(cleanData);
        }
        showToast('Hasil Koreksi Dihapus', json.message || 'Hasil koreksi siswa berhasil dihapus secara permanen.', 'info');
        if (callback) callback(true);
        return true;
      } else {
        throw new Error(parsed.error || json?.message || 'Server gagal memproses penghapusan data koreksi.');
      }
    } catch (err: any) {
      console.error('[deleteSubmission Error]:', err);
      stateRef.current = previousState;
      setState(previousState);
      persistLocalState(previousState);
      showToast('Gagal Menghapus Hasil Koreksi', err.message || 'Terjadi kendala pada server.', 'error');
      if (callback) callback(false);
      return false;
    }
  };

  const saveStudent = async (student: Student): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    let updated = [...(cur.students || [])];
    const cleanCanonical = (str: string) => (str || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const isValidRealNisn = (val: string) => {
      if (!val) return false;
      const clean = val.trim();
      if (clean === '' || clean === '-' || clean === '0' || clean.length < 8) return false;
      if (/^0+$/.test(clean) || clean.startsWith('0087412')) return false;
      return /^\d{8,12}$/.test(clean);
    };

    const cleanNama = (student.nama || '').trim().toUpperCase();
    const cleanKelas = (student.kelas || 'X.1').trim();
    const cleanNisn = (student.nisn || '-').trim();

    const cleanStudent: Student = {
      ...student,
      id: student.id || `std-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      nama: cleanNama,
      nisn: cleanNisn,
      kelas: cleanKelas,
    };

    // Find existing student by ID, or by valid NISN, or by same Name + Class
    const idx = updated.findIndex(
      (s) =>
        (student.id && s.id === student.id) ||
        (isValidRealNisn(cleanNisn) && isValidRealNisn(s.nisn) && s.nisn.trim() === cleanNisn) ||
        (s.nama.trim().toUpperCase() === cleanNama && cleanCanonical(s.kelas) === cleanCanonical(cleanKelas))
    );

    if (idx >= 0) {
      cleanStudent.id = updated[idx].id; // Keep persistent ID
      cleanStudent.noUrut = cleanStudent.noUrut || updated[idx].noUrut;
      updated[idx] = cleanStudent;
    } else {
      cleanStudent.noUrut = cleanStudent.noUrut || updated.filter((s) => cleanCanonical(s.kelas) === cleanCanonical(cleanKelas)).length + 1;
      updated.push(cleanStudent);
    }

    // Auto-register missing class and recalculate class student counts
    const updatedClasses = [...(cur.classes || [])];
    const canonicalTargetClass = cleanCanonical(cleanKelas);
    const existingClassIdx = updatedClasses.findIndex(
      (c) => cleanCanonical(c.nama) === canonicalTargetClass
    );

    const studentCount = updated.filter((s) => cleanCanonical(s.kelas) === canonicalTargetClass).length;

    if (existingClassIdx >= 0) {
      updatedClasses[existingClassIdx] = {
        ...updatedClasses[existingClassIdx],
        totalSiswa: studentCount,
      };
    } else {
      updatedClasses.push({
        id: `cls-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        nama: cleanKelas,
        fase: cleanKelas.startsWith('X.') ? 'Fase E' : 'Fase F',
        waliKelas: '-',
        totalSiswa: studentCount,
      });
    }

    const interimState = { ...cur, version: (cur.version || 1) + 1, students: updated, classes: updatedClasses };
    const newState = deduplicateAppState(interimState);
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Siswa Tersimpan', `Data siswa ${cleanStudent.nama} berhasil disimpan dan tampil di sistem.`, 'success');
    syncStateToServer(newState);
    return true;
  };

  const saveStudentsBatch = async (newStudents: Student[]): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !newStudents || newStudents.length === 0) return false;
    const existing = [...(cur.students || [])];
    const cleanCanonical = (str: string) => (str || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const isValidRealNisn = (val: string) => {
      if (!val) return false;
      const clean = val.trim();
      if (clean === '' || clean === '-' || clean === '0' || clean.length < 8) return false;
      if (/^0+$/.test(clean) || clean.startsWith('0087412')) return false;
      return /^\d{8,12}$/.test(clean);
    };
    
    newStudents.forEach((ns, index) => {
      const cleanNama = (ns.nama || '').trim().toUpperCase();
      const cleanKelas = (ns.kelas || 'X.1').trim();
      const cleanNisn = (ns.nisn || '-').trim();

      const cleanNs: Student = {
        ...ns,
        nama: cleanNama,
        nisn: cleanNisn,
        kelas: cleanKelas,
      };

      const idx = existing.findIndex(
        (s) =>
          (cleanNs.id && s.id === cleanNs.id) ||
          (isValidRealNisn(cleanNisn) && isValidRealNisn(s.nisn) && s.nisn.trim() === cleanNisn) ||
          (s.nama.trim().toUpperCase() === cleanNama && cleanCanonical(s.kelas) === cleanCanonical(cleanKelas))
      );
      if (idx >= 0) {
        cleanNs.id = existing[idx].id;
        existing[idx] = { ...existing[idx], ...cleanNs };
      } else {
        existing.push({
          ...cleanNs,
          id: cleanNs.id || `std-${Date.now()}-${index}-${Math.random().toString(36).substr(2, 6)}`,
          noUrut: cleanNs.noUrut || existing.filter((s) => cleanCanonical(s.kelas) === cleanCanonical(cleanKelas)).length + 1,
        });
      }
    });

    // Auto-register missing classes and sync student counts
    const updatedClasses = [...(cur.classes || [])];
    const uniqueClassNames = Array.from(new Set(existing.map((s) => s.kelas).filter(Boolean)));
    
    uniqueClassNames.forEach((clsName) => {
      const canonName = cleanCanonical(clsName);
      const classIdx = updatedClasses.findIndex((c) => cleanCanonical(c.nama) === canonName);
      const studentCount = existing.filter((s) => cleanCanonical(s.kelas) === canonName).length;
      if (classIdx >= 0) {
        updatedClasses[classIdx] = {
          ...updatedClasses[classIdx],
          totalSiswa: studentCount,
        };
      } else {
        updatedClasses.push({
          id: `cls-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          nama: clsName,
          fase: clsName.startsWith('X.') ? 'Fase E' : 'Fase F',
          waliKelas: '-',
          totalSiswa: studentCount,
        });
      }
    });

    const interimState = { ...cur, version: (cur.version || 1) + 1, students: existing, classes: updatedClasses };
    const newState = deduplicateAppState(interimState);
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Data Siswa Tersimpan', `${newStudents.length} data siswa berhasil diverifikasi, tampil di tabel & disinkronkan.`, 'success');
    syncStateToServer(newState);
    return true;
  };

  const deleteStudent = async (id: string, callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const previousState = cur;

    // 1. Optimistic UI update
    const updated = (cur.students || []).filter((s) => s.id !== id);
    const newDeletedIds = Array.from(new Set([...(cur.deletedIds || []), id]));
    const newState = { ...cur, version: (cur.version || 1) + 1, students: updated, deletedIds: newDeletedIds };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    try {
      const res = await fetch(`/api/students/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      let parsed = await safeParseJsonResponse(res, 'server penghapusan siswa');
      if (parsed.isHtml || parsed.status === 404 || parsed.status === 405 || parsed.status === 501) {
        const pRes = await fetch('/api/state/patch', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            slice: 'students',
            delta: { mode: 'delta', deletedIds: [id] },
            deviceId: crossTabSyncEngine.getDeviceId(),
            tabId: crossTabSyncEngine.getTabId(),
            updatedAtMs: Date.now(),
          }),
        });
        parsed = await safeParseJsonResponse(pRes, 'server penghapusan siswa');
      }
      const json = parsed.data;
      if (parsed.ok && json && json.success) {
        if (json.data) {
          const cleanData = normalizeStateSubjects(json.data as AppState);
          cleanData.deletedIds = Array.from(new Set([...newDeletedIds, ...(cleanData.deletedIds || [])]));
          stateRef.current = cleanData;
          setState(cleanData);
          persistLocalState(cleanData);
        }
        showToast('Siswa Dihapus', json.message || 'Data siswa berhasil dihapus.', 'info');
        if (callback) callback(true);
        return true;
      } else {
        throw new Error(parsed.error || json?.message || 'Server gagal menghapus data siswa.');
      }
    } catch (err: any) {
      console.error('[deleteStudent Error]:', err);
      stateRef.current = previousState;
      setState(previousState);
      persistLocalState(previousState);
      showToast('Gagal Menghapus Siswa', err.message || 'Terjadi kesalahan.', 'error');
      if (callback) callback(false);
      return false;
    }
  };

  const deleteStudentsBatch = async (ids: string[], callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !ids || ids.length === 0) return false;
    const previousState = cur;

    // 1. Optimistic UI update
    const idSet = new Set(ids);
    const updated = (cur.students || []).filter((s) => !idSet.has(s.id));
    const newDeletedIds = Array.from(new Set([...(cur.deletedIds || []), ...ids]));
    const newState = { ...cur, version: (cur.version || 1) + 1, students: updated, deletedIds: newDeletedIds };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    try {
      const res = await fetch('/api/students/delete-batch', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ids }),
      });
      let parsed = await safeParseJsonResponse(res, 'server penghapusan batch siswa');
      if (parsed.isHtml || parsed.status === 404 || parsed.status === 405 || parsed.status === 501) {
        const pRes = await fetch('/api/state/patch', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            slice: 'students',
            delta: { mode: 'delta', deletedIds: ids },
            deviceId: crossTabSyncEngine.getDeviceId(),
            tabId: crossTabSyncEngine.getTabId(),
            updatedAtMs: Date.now(),
          }),
        });
        parsed = await safeParseJsonResponse(pRes, 'server penghapusan batch siswa');
      }
      const json = parsed.data;
      if (parsed.ok && json && json.success) {
        if (json.data) {
          const cleanData = normalizeStateSubjects(json.data as AppState);
          cleanData.deletedIds = Array.from(new Set([...newDeletedIds, ...(cleanData.deletedIds || [])]));
          stateRef.current = cleanData;
          setState(cleanData);
          persistLocalState(cleanData);
        }
        showToast('Siswa Dihapus', json.message || `${ids.length} data siswa berhasil dihapus.`, 'info');
        if (callback) callback(true);
        return true;
      } else {
        throw new Error(parsed.error || json?.message || 'Server gagal menghapus data siswa batch.');
      }
    } catch (err: any) {
      console.error('[deleteStudentsBatch Error]:', err);
      stateRef.current = previousState;
      setState(previousState);
      persistLocalState(previousState);
      showToast('Gagal Menghapus Batch', err.message || 'Terjadi kesalahan.', 'error');
      if (callback) callback(false);
      return false;
    }
  };

  const saveClass = async (cls: ClassItem): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !cls || !cls.nama || !cls.nama.trim()) return false;
    
    const cleanCanonical = (str: string) => (str || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const canonicalName = cleanCanonical(cls.nama);
    const cleanNama = cls.nama.trim();

    // Always calculate real enrolled student count
    const realCount = (cur.students || []).filter((s) => cleanCanonical(s.kelas) === canonicalName).length;
    const cleanClass: ClassItem = {
      ...cls,
      nama: cleanNama,
      totalSiswa: realCount,
    };

    let updated = [...(cur.classes || [])];
    const idx = updated.findIndex((c) => c.id === cleanClass.id || cleanCanonical(c.nama) === canonicalName);
    if (idx >= 0) {
      updated[idx] = { ...updated[idx], ...cleanClass, id: updated[idx].id };
    } else {
      cleanClass.id = cleanClass.id || `cls-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
      updated.push(cleanClass);
    }
    const newState = { ...cur, version: (cur.version || 1) + 1, classes: updated };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Kelas Tersimpan', `Data kelas ${cleanClass.nama} berhasil disimpan dan tampil di sistem.`, 'success');
    syncStateToServer(newState);
    return true;
  };

  const deleteClass = async (id: string, callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const previousState = cur;

    // 1. Optimistic UI update
    const targetClass = (cur.classes || []).find((c) => c.id === id);
    const updatedClasses = (cur.classes || []).filter((c) => c.id !== id);

    // Cascade delete: Purge any students registered to this deleted class to prevent orphaned data
    let updatedStudents = cur.students || [];
    if (targetClass) {
      updatedStudents = updatedStudents.filter((s) => s.kelas !== targetClass.nama);
    }

    const newDeletedIds = Array.from(
      new Set([
        ...(cur.deletedIds || []),
        id,
        ...(targetClass ? [targetClass.nama, targetClass.nama.toLowerCase().replace(/[^a-z0-9]/g, '')] : []),
      ])
    );

    const newState = {
      ...cur,
      version: (cur.version || 1) + 1,
      classes: updatedClasses,
      students: updatedStudents,
      deletedIds: newDeletedIds,
    };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    try {
      const res = await fetch(`/api/classes/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      let parsed = await safeParseJsonResponse(res, 'server penghapusan kelas');
      if (parsed.isHtml || parsed.status === 404 || parsed.status === 405 || parsed.status === 501) {
        const pRes = await fetch('/api/state/patch', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            slice: 'classes',
            delta: { mode: 'delta', deletedIds: [id] },
            deviceId: crossTabSyncEngine.getDeviceId(),
            tabId: crossTabSyncEngine.getTabId(),
            updatedAtMs: Date.now(),
          }),
        });
        parsed = await safeParseJsonResponse(pRes, 'server penghapusan kelas');
      }
      const json = parsed.data;
      if (parsed.ok && json && json.success) {
        if (json.data) {
          const cleanData = normalizeStateSubjects(json.data as AppState);
          cleanData.deletedIds = Array.from(new Set([...newDeletedIds, ...(cleanData.deletedIds || [])]));
          stateRef.current = cleanData;
          setState(cleanData);
          persistLocalState(cleanData);
        }
        showToast('Kelas Dihapus', json.message || 'Data kelas berhasil dihapus.', 'info');
        if (callback) callback(true);
        return true;
      } else {
        throw new Error(parsed.error || json?.message || 'Gagal menghapus kelas di server.');
      }
    } catch (err: any) {
      console.error('[deleteClass Error]:', err);
      stateRef.current = previousState;
      setState(previousState);
      persistLocalState(previousState);
      showToast('Gagal Menghapus Kelas', err.message || 'Terjadi kesalahan.', 'error');
      if (callback) callback(false);
      return false;
    }
  };

  const saveSubject = async (sbj: SubjectItem): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !sbj || !sbj.nama || !sbj.nama.trim()) return false;

    // Check if subject was renamed from a previous name
    let oldName: string | null = null;
    let updatedSubjects = [...(cur.subjects || [])];
    const cleanNama = sbj.nama.trim();

    const idx = updatedSubjects.findIndex((s) => s.id === sbj.id);
    if (idx >= 0) {
      const existing = updatedSubjects[idx];
      if (existing.nama && existing.nama.trim().toLowerCase() !== cleanNama.toLowerCase()) {
        oldName = existing.nama.trim();
      }
      updatedSubjects[idx] = {
        ...existing,
        ...sbj,
        nama: cleanNama,
        id: existing.id || sbj.id,
      };
    } else {
      const nameMatchIdx = updatedSubjects.findIndex((s) => s.nama.trim().toLowerCase() === cleanNama.toLowerCase());
      if (nameMatchIdx >= 0) {
        updatedSubjects[nameMatchIdx] = {
          ...updatedSubjects[nameMatchIdx],
          ...sbj,
          nama: cleanNama,
        };
      } else {
        const newId = sbj.id || `sbj-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
        updatedSubjects.push({
          ...sbj,
          id: newId,
          nama: cleanNama,
        });
      }
    }

    const renameMap: Record<string, string> = {};
    if (oldName) {
      renameMap[oldName] = cleanNama;
      renameMap[oldName.toLowerCase()] = cleanNama;
    }

    // Two-way cascading sync: Update all teachers' mataPelajaran & assessments with new official name
    const interimState: AppState = {
      ...cur,
      subjects: updatedSubjects,
    };
    const cleanState = normalizeStateSubjects(interimState, renameMap);

    const newState: AppState = {
      ...cleanState,
      version: (cur.version || 1) + 1,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);

    // Keep currentUser synchronized if their subject was renamed
    if (currentUser) {
      const updatedCurUser = newState.teachers.find((t) => t.id === currentUser.id);
      if (updatedCurUser) {
        setCurrentUserState(updatedCurUser);
        sessionStorage.setItem('smantri_user_id', updatedCurUser.id);
        safeSetItem('smantri_user_id', updatedCurUser.id);
      }
    }

    showToast(
      'Mata Pelajaran Tersimpan',
      oldName
        ? `Mapel "${oldName}" berhasil diubah menjadi "${cleanNama}", dan data seluruh akun guru telah otomatis diperbarui.`
        : `Mapel ${cleanNama} berhasil disimpan.`,
      'success'
    );
    syncStateToServer(newState);
    return true;
  };

  const deleteSubject = async (id: string, callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const previousState = cur;

    // 1. Optimistic UI update
    const target = (cur.subjects || []).find((s) => s.id === id);
    const updatedSubjects = (cur.subjects || []).filter((s) => s.id !== id);

    // Clean up deleted subject from teachers' assigned subjects
    let updatedTeachers = cur.teachers || [];
    if (target) {
      const deletedNameLower = target.nama.trim().toLowerCase();
      updatedTeachers = updatedTeachers.map((t) => ({
        ...t,
        mataPelajaran: (t.mataPelajaran || []).filter((m) => m.trim().toLowerCase() !== deletedNameLower),
      }));
    }

    const newDeletedIds = Array.from(
      new Set([
        ...(cur.deletedIds || []),
        id,
        ...(target ? [target.nama, target.nama.trim().toLowerCase()] : []),
      ])
    );

    const interimState: AppState = {
      ...cur,
      subjects: updatedSubjects,
      teachers: updatedTeachers,
      deletedIds: newDeletedIds,
    };
    const cleanState = normalizeStateSubjects(interimState);

    const newState: AppState = {
      ...cleanState,
      version: (cur.version || 1) + 1,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    if (currentUser) {
      const updatedCurUser = newState.teachers.find((t) => t.id === currentUser.id);
      if (updatedCurUser) {
        setCurrentUserState(updatedCurUser);
        sessionStorage.setItem('smantri_user_id', updatedCurUser.id);
        safeSetItem('smantri_user_id', updatedCurUser.id);
      }
    }

    try {
      const res = await fetch(`/api/subjects/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      let parsed = await safeParseJsonResponse(res, 'server penghapusan mata pelajaran');
      if (parsed.isHtml || parsed.status === 404 || parsed.status === 405 || parsed.status === 501) {
        const pRes = await fetch('/api/state/patch', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            slice: 'subjects',
            delta: { mode: 'delta', deletedIds: [id] },
            deviceId: crossTabSyncEngine.getDeviceId(),
            tabId: crossTabSyncEngine.getTabId(),
            updatedAtMs: Date.now(),
          }),
        });
        parsed = await safeParseJsonResponse(pRes, 'server penghapusan mata pelajaran');
      }
      const json = parsed.data;
      if (parsed.ok && json && json.success) {
        if (json.data) {
          const cleanData = normalizeStateSubjects(json.data as AppState);
          cleanData.deletedIds = Array.from(new Set([...newDeletedIds, ...(cleanData.deletedIds || [])]));
          stateRef.current = cleanData;
          setState(cleanData);
          persistLocalState(cleanData);
        }
        showToast('Mata Pelajaran Dihapus', json.message || 'Data mapel & referensi di akun guru berhasil dibersihkan.', 'info');
        if (callback) callback(true);
        return true;
      } else {
        throw new Error(parsed.error || json?.message || 'Gagal menghapus mata pelajaran di server.');
      }
    } catch (err: any) {
      console.error('[deleteSubject Error]:', err);
      stateRef.current = previousState;
      setState(previousState);
      persistLocalState(previousState);
      showToast('Gagal Menghapus Mapel', err.message || 'Terjadi kesalahan.', 'error');
      if (callback) callback(false);
      return false;
    }
  };

  const saveSubjectsBatch = async (subjectsToSave: SubjectItem[]): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !subjectsToSave || subjectsToSave.length === 0) return false;

    const renameMap: Record<string, string> = {};
    const existingList = [...(cur.subjects || [])];

    subjectsToSave.forEach((newSbj, index) => {
      if (!newSbj || !newSbj.nama || !newSbj.nama.trim()) return;
      const cleanNama = newSbj.nama.trim();

      const idx = existingList.findIndex(
        (s) =>
          (s.id && s.id === newSbj.id) ||
          s.nama.trim().toLowerCase() === cleanNama.toLowerCase()
      );

      if (idx >= 0) {
        const existing = existingList[idx];
        if (existing.nama && existing.nama.trim().toLowerCase() !== cleanNama.toLowerCase()) {
          renameMap[existing.nama.trim()] = cleanNama;
        }
        existingList[idx] = {
          ...existing,
          ...newSbj,
          id: existing.id || newSbj.id,
          nama: cleanNama,
          kode: newSbj.kode || existing.kode,
          guruPengampu: newSbj.guruPengampu && newSbj.guruPengampu.length > 0 ? newSbj.guruPengampu : existing.guruPengampu,
          guruAssignments: newSbj.guruAssignments && newSbj.guruAssignments.length > 0 ? newSbj.guruAssignments : existing.guruAssignments,
          kelasAjar: newSbj.kelasAjar && newSbj.kelasAjar.length > 0 ? newSbj.kelasAjar : existing.kelasAjar,
        };
      } else {
        const newId = newSbj.id || `sbj-${Date.now()}-${index}-${Math.random().toString(36).substring(2, 6)}`;
        existingList.push({
          ...newSbj,
          id: newId,
          nama: cleanNama,
        });
      }
    });

    const interimState: AppState = {
      ...cur,
      subjects: existingList,
    };
    const cleanState = normalizeStateSubjects(interimState, renameMap);

    const newState: AppState = {
      ...cleanState,
      version: (cur.version || 1) + 1,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);

    if (currentUser) {
      const updatedCurUser = newState.teachers.find((t) => t.id === currentUser.id);
      if (updatedCurUser) {
        setCurrentUserState(updatedCurUser);
        sessionStorage.setItem('smantri_user_id', updatedCurUser.id);
        safeSetItem('smantri_user_id', updatedCurUser.id);
      }
    }

    showToast(
      'Mata Pelajaran Berhasil Disimpan',
      `${subjectsToSave.length} mata pelajaran telah tersimpan ke sistem database.`,
      'success'
    );
    syncStateToServer(newState);
    return true;
  };

  const replaceSubjectsAll = async (newSubjects: SubjectItem[]): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const defaultKktp = 75;
    const cleanList: SubjectItem[] = newSubjects.map((s, idx) => {
      const cleanNama = s.nama.trim();
      const base = typeof s.kktp === 'number' && s.kktp > 0 ? s.kktp : defaultKktp;
      const kX = typeof s.kktpX === 'number' && s.kktpX > 0 ? s.kktpX : base;
      const kXI = typeof s.kktpXI === 'number' && s.kktpXI > 0 ? s.kktpXI : base;
      const kXII = typeof s.kktpXII === 'number' && s.kktpXII > 0 ? s.kktpXII : base;

      const guruPengampu = Array.isArray(s.guruPengampu)
        ? Array.from(new Set(s.guruPengampu.filter((g) => g && typeof g === 'string' && g.trim().length > 0)))
        : [];

      const guruAssignments = Array.isArray(s.guruAssignments) && s.guruAssignments.length > 0
        ? s.guruAssignments
        : guruPengampu.map((gName) => ({
            teacherId: gName,
            teacherName: gName,
            kktp: base,
            kktpX: kX,
            kktpXI: kXI,
            kktpXII: kXII,
            kelasAjar: s.kelasAjar || (cur.classes || []).map((c) => c.nama),
          }));

      return {
        ...s,
        id: s.id || `sbj-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
        kode: s.kode ? s.kode.trim() : `MP-${idx + 1}`,
        nama: cleanNama,
        kktp: base,
        kktpX: kX,
        kktpXI: kXI,
        kktpXII: kXII,
        guruPengampu,
        guruAssignments,
        kelasAjar: Array.isArray(s.kelasAjar) ? s.kelasAjar : (cur.classes || []).map((c) => c.nama),
      };
    });

    const interimState: AppState = {
      ...cur,
      subjects: cleanList,
    };
    const cleanState = normalizeStateSubjects(interimState);

    const newState: AppState = {
      ...cleanState,
      version: (cur.version || 1) + 1,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);

    try {
      await fetch('/api/subjects/replace-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subjects: cleanList }),
      });
    } catch (e) {}

    await syncStateToServer(newState);

    showToast(
      'Mata Pelajaran Diperbarui Total',
      `Berhasil memperbarui ${cleanList.length} mata pelajaran dari file Excel.`,
      'success'
    );
    return true;
  };

  const importSubjectsComplete = async (
    subjectsToImport: SubjectItem[],
    mode: 'replace' | 'merge',
    autoRegisterTeachers: boolean = true,
    autoRegisterClasses: boolean = true,
    newTeachersList: string[] = [],
    newClassesList: string[] = []
  ): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !subjectsToImport || subjectsToImport.length === 0) return false;

    const defaultKktp = 75;

    // 1. Prepare classes atomically
    let updatedClasses = [...(cur.classes || [])];
    if (autoRegisterClasses && Array.isArray(newClassesList) && newClassesList.length > 0) {
      newClassesList.forEach((clsName) => {
        if (!updatedClasses.some((c) => c.nama.toLowerCase().trim() === clsName.toLowerCase().trim())) {
          updatedClasses.push({
            id: `cls-auto-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            nama: clsName,
            fase: detectGradeLevel(clsName) === 'X' ? 'Fase E' : 'Fase F',
            waliKelas: '-',
            totalSiswa: (cur.students || []).filter((st) => isClassMatch(st.kelas, clsName)).length,
          });
        }
      });
    }

    // 2. Prepare teachers atomically
    let updatedTeachers = [...(cur.teachers || [])];
    if (autoRegisterTeachers && Array.isArray(newTeachersList) && newTeachersList.length > 0) {
      newTeachersList.forEach((tName) => {
        if (!updatedTeachers.some((t) => t.nama.toLowerCase().trim() === tName.toLowerCase().trim())) {
          const cleanUser =
            tName
              .toLowerCase()
              .replace(/[^a-z0-9]/g, '')
              .substring(0, 16) || `guru_${Date.now()}`;
          const taughtSubjects = subjectsToImport
            .filter((s) => s.guruPengampu?.includes(tName))
            .map((s) => s.nama);

          updatedTeachers.push({
            id: `tch-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            nama: tName,
            username: cleanUser,
            password: '123',
            role: 'guru',
            status: 'offline',
            mataPelajaran: taughtSubjects,
          });
        }
      });
    }

    // 3. Prepare clean subjects
    const cleanList: SubjectItem[] = subjectsToImport.map((s, idx) => {
      const cleanNama = s.nama.trim();
      const base = typeof s.kktp === 'number' && s.kktp > 0 ? s.kktp : defaultKktp;
      const kX = typeof s.kktpX === 'number' && s.kktpX > 0 ? s.kktpX : base;
      const kXI = typeof s.kktpXI === 'number' && s.kktpXI > 0 ? s.kktpXI : base;
      const kXII = typeof s.kktpXII === 'number' && s.kktpXII > 0 ? s.kktpXII : base;

      const guruPengampu = Array.isArray(s.guruPengampu)
        ? Array.from(new Set(s.guruPengampu.filter((g) => typeof g === 'string' && g.trim().length > 0)))
        : [];

      const guruAssignments = Array.isArray(s.guruAssignments) && s.guruAssignments.length > 0
        ? s.guruAssignments
        : guruPengampu.map((gName) => ({
            teacherId: gName,
            teacherName: gName,
            kktp: base,
            kktpX: kX,
            kktpXI: kXI,
            kktpXII: kXII,
            kelasAjar: s.kelasAjar && s.kelasAjar.length > 0 ? s.kelasAjar : updatedClasses.map((c) => c.nama),
          }));

      return {
        ...s,
        id: s.id || `sbj-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
        kode: s.kode ? s.kode.trim() : `MP-${idx + 1}`,
        nama: cleanNama,
        kktp: base,
        kktpX: kX,
        kktpXI: kXI,
        kktpXII: kXII,
        guruPengampu,
        guruAssignments,
        kelasAjar: Array.isArray(s.kelasAjar) ? s.kelasAjar : updatedClasses.map((c) => c.nama),
      };
    });

    let finalSubjects: SubjectItem[] = [];
    if (mode === 'replace') {
      finalSubjects = cleanList;
    } else {
      const existing = [...(cur.subjects || [])];
      cleanList.forEach((newSbj) => {
        const idx = existing.findIndex(
          (s) =>
            (s.id && s.id === newSbj.id) ||
            s.nama.trim().toLowerCase() === newSbj.nama.trim().toLowerCase()
        );
        if (idx >= 0) {
          existing[idx] = {
            ...existing[idx],
            ...newSbj,
            guruPengampu: Array.from(new Set([...(existing[idx].guruPengampu || []), ...(newSbj.guruPengampu || [])])),
            kelasAjar: Array.from(new Set([...(existing[idx].kelasAjar || []), ...(newSbj.kelasAjar || [])])),
          };
        } else {
          existing.push(newSbj);
        }
      });
      finalSubjects = existing;
    }

    // Update teachers' mataPelajaran for newly assigned subjects
    updatedTeachers = updatedTeachers.map((t) => {
      const additional = finalSubjects
        .filter((s) => (s.guruPengampu || []).includes(t.nama))
        .map((s) => s.nama);
      const combined = Array.from(new Set([...(t.mataPelajaran || []), ...additional]));
      return {
        ...t,
        mataPelajaran: combined,
      };
    });

    const interimState: AppState = {
      ...cur,
      classes: updatedClasses,
      teachers: updatedTeachers,
      subjects: finalSubjects,
    };
    const cleanState = normalizeStateSubjects(interimState);

    const newState: AppState = {
      ...cleanState,
      version: (cur.version || 1) + 1,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);

    if (currentUser) {
      const updatedCurUser = newState.teachers.find((t) => t.id === currentUser.id);
      if (updatedCurUser) {
        setCurrentUserState(updatedCurUser);
        sessionStorage.setItem('smantri_user_id', updatedCurUser.id);
        safeSetItem('smantri_user_id', updatedCurUser.id);
      }
    }

    if (mode === 'replace') {
      try {
        await fetch('/api/subjects/replace-all', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subjects: cleanState.subjects }),
        });
      } catch (e) {}
    }

    showToast(
      mode === 'replace' ? 'Mata Pelajaran Diperbarui Total' : 'Mata Pelajaran Ditambahkan',
      `${cleanList.length} mata pelajaran dari file Excel berhasil diterapkan permanen ke sistem.`,
      'success'
    );
    syncStateToServer(newState);
    return true;
  };

  const deleteSubjectsBatch = async (ids: string[], callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !ids || ids.length === 0) return false;
    const previousState = cur;

    // 1. Optimistic UI update
    const idSet = new Set(ids);
    const targetNames = new Set((cur.subjects || []).filter((s) => idSet.has(s.id)).map((s) => s.nama.trim().toLowerCase()));
    const updatedSubjects = (cur.subjects || []).filter((s) => !idSet.has(s.id));

    const updatedTeachers = (cur.teachers || []).map((t) => ({
      ...t,
      mataPelajaran: (t.mataPelajaran || []).filter((m) => !targetNames.has(m.trim().toLowerCase())),
    }));

    const interimState: AppState = {
      ...cur,
      subjects: updatedSubjects,
      teachers: updatedTeachers,
    };
    const cleanState = normalizeStateSubjects(interimState);

    const newState: AppState = {
      ...cleanState,
      version: (cur.version || 1) + 1,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    if (currentUser) {
      const updatedCurUser = newState.teachers.find((t) => t.id === currentUser.id);
      if (updatedCurUser) {
        setCurrentUserState(updatedCurUser);
        sessionStorage.setItem('smantri_user_id', updatedCurUser.id);
        safeSetItem('smantri_user_id', updatedCurUser.id);
      }
    }

    try {
      const res = await fetch('/api/subjects/delete-batch', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ids }),
      });
      let parsed = await safeParseJsonResponse(res, 'server penghapusan batch mata pelajaran');
      if (parsed.isHtml || parsed.status === 404 || parsed.status === 405 || parsed.status === 501) {
        const pRes = await fetch('/api/state/patch', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            slice: 'subjects',
            delta: { mode: 'delta', deletedIds: ids },
            deviceId: crossTabSyncEngine.getDeviceId(),
            tabId: crossTabSyncEngine.getTabId(),
            updatedAtMs: Date.now(),
          }),
        });
        parsed = await safeParseJsonResponse(pRes, 'server penghapusan batch mata pelajaran');
      }
      const json = parsed.data;
      if (parsed.ok && json && json.success) {
        if (json.data) {
          const cleanData = normalizeStateSubjects(json.data as AppState);
          stateRef.current = cleanData;
          setState(cleanData);
          persistLocalState(cleanData);
        }
        showToast('Mapel Dihapus', json.message || `${ids.length} mata pelajaran berhasil dihapus.`, 'info');
        if (callback) callback(true);
        return true;
      } else {
        throw new Error(parsed.error || json?.message || 'Server gagal menghapus batch mata pelajaran.');
      }
    } catch (err: any) {
      console.error('[deleteSubjectsBatch Error]:', err);
      stateRef.current = previousState;
      setState(previousState);
      persistLocalState(previousState);
      showToast('Gagal Menghapus Batch', err.message || 'Terjadi kesalahan.', 'error');
      if (callback) callback(false);
      return false;
    }
  };

  const saveFeedback = async (feedback: TeacherFeedback): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentFeedbacks = cur.feedbacks || [];
    let updated = [...currentFeedbacks];
    const resolvedId = feedback.id || `fb-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const normalizedFeedback: TeacherFeedback = {
      ...feedback,
      id: resolvedId,
      createdAt: feedback.createdAt || new Date().toISOString(),
      status: feedback.status || 'Baru',
    };
    const idx = updated.findIndex((f) => f.id === resolvedId);
    if (idx >= 0) {
      updated[idx] = normalizedFeedback;
    } else {
      updated.unshift(normalizedFeedback);
    }
    const senderDisplay = normalizedFeedback.userRole || 'Guru / GTK';
    const feedbackNotif: AppNotification = {
      id: `notif-fb-${resolvedId}-${Date.now()}`,
      recipientId: 'ROLE_ADMIN',
      recipientRole: 'admin',
      category: 'feedback_baru',
      title: 'Masukan & Saran Baru dari Pendidik',
      message: `${normalizedFeedback.teacherName} (${senderDisplay}) mengirimkan ${normalizedFeedback.kategori}: "${normalizedFeedback.judul}"${normalizedFeedback.rating ? ` (${normalizedFeedback.rating}★)` : ''}.`,
      targetModule: 'manajemen-data',
      targetView: 'feedback-center',
      targetId: resolvedId,
      read: false,
      createdAt: new Date().toISOString(),
      priority: normalizedFeedback.kategori === 'Kritik / Laporan Kendala' ? 'high' : 'normal',
      senderName: normalizedFeedback.teacherName,
      senderRole: senderDisplay,
    };
    const currentNotifs = cur.notifications || [];
    const updatedNotifs = [feedbackNotif, ...currentNotifs].slice(0, 150);

    const newState = { ...cur, version: (cur.version || 1) + 1, feedbacks: updated, notifications: updatedNotifs };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Masukan & Saran Terkirim!', 'Terima kasih, aspirasi Anda otomatis diteruskan ke Administrator untuk ditindaklanjuti.', 'success');
    syncStateToServer(newState, true);
    return true;
  };

  const updateFeedbackStatus = async (
    id: string,
    status: 'Baru' | 'Ditinjau' | 'Ditindaklanjuti',
    adminNote?: string
  ): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentFeedbacks = cur.feedbacks || [];
    const targetFeedback = currentFeedbacks.find((f) => f.id === id);
    const nowIso = new Date().toISOString();
    const activeAdminName = currentUser?.nama || 'Administrator Sekolah';

    const updated = currentFeedbacks.map((f) => {
      if (f.id === id) {
        return {
          ...f,
          status,
          updatedAt: nowIso,
          respondedBy: activeAdminName,
          ...(adminNote !== undefined ? { adminNote } : {}),
        };
      }
      return f;
    });

    let updatedNotifs = cur.notifications || [];
    if (targetFeedback && targetFeedback.teacherId && status !== 'Baru') {
      const cleanNote = (adminNote !== undefined ? adminNote : targetFeedback.adminNote || '').trim();
      const responseNotif: AppNotification = {
        id: `notif-fb-res-${id}-${Date.now()}`,
        recipientId: targetFeedback.teacherId,
        recipientRole: 'guru',
        category: 'feedback_baru',
        title: `Tindak Lanjut Masukan: ${status}`,
        message: cleanNote
          ? `Masukan "${targetFeedback.judul}" telah berstatus ${status}. Tanggapan Administrator: "${cleanNote}".`
          : `Masukan "${targetFeedback.judul}" telah diperbarui statusnya menjadi "${status}" oleh ${activeAdminName}.`,
        targetModule: 'masukan-saran',
        targetView: 'feedback-riwayat',
        targetId: id,
        read: false,
        createdAt: nowIso,
        priority: status === 'Ditindaklanjuti' ? 'high' : 'normal',
        senderName: activeAdminName,
        senderRole: 'Administrator',
      };
      updatedNotifs = [responseNotif, ...updatedNotifs].slice(0, 150);
    }

    const newState = { ...cur, version: (cur.version || 1) + 1, feedbacks: updated, notifications: updatedNotifs };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Status Diperbarui', `Status masukan berhasil diubah menjadi "${status}" dan notifikasi otomatis dikirim ke pengirim.`, 'success');
    syncStateToServer(newState, true);
    return true;
  };

  const deleteFeedback = async (id: string, callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const previousState = cur;

    // 1. Optimistic UI update
    const currentFeedbacks = cur.feedbacks || [];
    const updated = currentFeedbacks.filter((f) => f.id !== id);
    const newState = { ...cur, version: (cur.version || 1) + 1, feedbacks: updated };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    try {
      const res = await fetch(`/api/feedbacks/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      let parsed = await safeParseJsonResponse(res, 'server penghapusan umpan balik');
      if (parsed.isHtml || parsed.status === 404 || parsed.status === 405 || parsed.status === 501) {
        const pRes = await fetch('/api/state/patch', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            slice: 'feedbacks',
            delta: { mode: 'delta', deletedIds: [id] },
            deviceId: crossTabSyncEngine.getDeviceId(),
            tabId: crossTabSyncEngine.getTabId(),
            updatedAtMs: Date.now(),
          }),
        });
        parsed = await safeParseJsonResponse(pRes, 'server penghapusan umpan balik');
      }
      const json = parsed.data;
      if (parsed.ok && json && json.success) {
        if (json.data) {
          const cleanData = normalizeStateSubjects(json.data as AppState);
          stateRef.current = cleanData;
          setState(cleanData);
          persistLocalState(cleanData);
        }
        showToast('Umpan Balik Dihapus', json.message || 'Data masukan guru berhasil dihapus.', 'info');
        if (callback) callback(true);
        return true;
      } else {
        throw new Error(parsed.error || json?.message || 'Server gagal menghapus feedback.');
      }
    } catch (err: any) {
      console.error('[deleteFeedback Error]:', err);
      stateRef.current = previousState;
      setState(previousState);
      persistLocalState(previousState);
      showToast('Gagal Menghapus', err.message || 'Terjadi kesalahan.', 'error');
      if (callback) callback(false);
      return false;
    }
  };

  const clearAllFeedbacks = async (): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const previousState = cur;
    const newState = { ...cur, version: (cur.version || 1) + 1, feedbacks: [] };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    try {
      const res = await fetch('/api/feedbacks', {
        method: 'DELETE',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      let parsed = await safeParseJsonResponse(res, 'server reset umpan balik');
      if (parsed.isHtml || parsed.status === 404 || parsed.status === 405 || parsed.status === 501) {
        const pRes = await fetch('/api/state/patch', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            slice: 'feedbacks',
            data: [],
            deviceId: crossTabSyncEngine.getDeviceId(),
            tabId: crossTabSyncEngine.getTabId(),
            updatedAtMs: Date.now(),
          }),
        });
        parsed = await safeParseJsonResponse(pRes, 'server reset umpan balik');
      }
      const json = parsed.data;
      if (parsed.ok && json && json.success) {
        showToast('Umpan Balik Direset', 'Seluruh data umpan balik guru berhasil direset ke semula.', 'success');
        return true;
      }
      throw new Error(parsed.error || json?.message || 'Server gagal mereset feedback.');
    } catch (err: any) {
      console.error('[clearAllFeedbacks Error]:', err);
      stateRef.current = previousState;
      setState(previousState);
      persistLocalState(previousState);
      showToast('Gagal Mereset', err.message || 'Tidak dapat mereset umpan balik di server.', 'error');
      return false;
    }
  };

  const addNotification = async (
    notifData: Omit<AppNotification, 'id' | 'createdAt' | 'read'> & { id?: string }
  ): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const notif: AppNotification = {
      ...notifData,
      id: notifData.id || `notif-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      createdAt: new Date().toISOString(),
      read: false,
    };

    const currentNotifs = cur.notifications || [];
    const isDup = currentNotifs.some(
      (n) =>
        n.recipientId === notif.recipientId &&
        n.category === notif.category &&
        n.targetId === notif.targetId &&
        Date.now() - new Date(n.createdAt).getTime() < 2 * 60 * 1000
    );
    if (isDup) return true;

    const updated = [notif, ...currentNotifs].slice(0, 150);
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      notifications: updated,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    syncStateToServer(newState);
    return true;
  };

  const markNotificationAsRead = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const currentNotifs = cur.notifications || [];
    const updated = currentNotifs.map((n) =>
      n.id === id ? { ...n, read: true, readAt: new Date().toISOString() } : n
    );

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      notifications: updated,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    syncStateToServer(newState);
    return true;
  };

  const markAllNotificationsAsRead = async (userId: string, role?: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const currentNotifs = cur.notifications || [];
    const updated = currentNotifs.map((n) => {
      const isForUser =
        n.recipientId === userId ||
        (role === 'admin' && (n.recipientId === 'ROLE_ADMIN' || n.recipientRole === 'admin')) ||
        (role === 'operator' && (n.recipientId === 'ROLE_OPERATOR' || n.recipientRole === 'operator')) ||
        ((role === 'guru' || role === 'kesiswaan') &&
          (n.recipientId === 'ALL_TEACHERS' || n.recipientRole === 'guru'));

      if (isForUser && !n.read) {
        return { ...n, read: true, readAt: new Date().toISOString() };
      }
      return n;
    });

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      notifications: updated,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    syncStateToServer(newState);
    return true;
  };

  const deleteNotification = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const currentNotifs = cur.notifications || [];
    const updated = currentNotifs.filter((n) => n.id !== id);

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      notifications: updated,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    syncStateToServer(newState);
    return true;
  };

  const clearAllNotifications = async (): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      notifications: [],
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    syncStateToServer(newState);
    return true;
  };

  const toggleFeedbackBestTestimonial = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const currentFeedbacks = cur.feedbacks || [];
    const updated = currentFeedbacks.map((f) => {
      if (f.id === id) {
        return { ...f, isBestTestimonial: !f.isBestTestimonial };
      }
      return f;
    });

    const newState = { ...cur, version: (cur.version || 1) + 1, feedbacks: updated };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncStateToServer(newState);
    showToast('Testimoni Diperbarui', 'Status testimoni unggulan berhasil diubah.', 'info');
    return true;
  };

  const saveBeritaAcara = async (item: BeritaAcaraItem): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.beritaAcaraList || [];
    let updated = [...currentList];
    const idx = updated.findIndex((b) => b.id === item.id);
    if (idx >= 0) {
      updated[idx] = item;
    } else {
      item.id = item.id || `ba-${Date.now()}`;
      item.uploadedAt = item.uploadedAt || new Date().toISOString();
      updated.unshift(item);
    }
    const newState = { ...cur, version: (cur.version || 1) + 1, beritaAcaraList: updated };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast(
      'Berita Acara Tersimpan!',
      `Berita Acara ${item.assessmentType} ${item.mataPelajaran} (${item.kelasRuang}) berhasil disimpan.`,
      'success'
    );
    syncStateToServer(newState);
    return true;
  };

  const deleteBeritaAcara = async (id: string, callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.beritaAcaraList || [];
    const updated = currentList.filter((b) => b.id !== id);
    const delSet = new Set<string>(Array.isArray(cur.deletedIds) ? cur.deletedIds : []);
    delSet.add(id);
    const newState = { ...cur, version: (cur.version || 1) + 1, beritaAcaraList: updated, deletedIds: Array.from(delSet) };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    await syncStateToServer(newState);
    showToast('Berita Acara Dihapus', 'Data Berita Acara berhasil dihapus.', 'info');
    if (callback) callback(true);
    return true;
  };

  const verifyBeritaAcaraKepsek = async (id: string, verified: boolean, catatan?: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.beritaAcaraList || [];
    const updated = currentList.map((item) => {
      if (item.id === id) {
        return {
          ...item,
          verifiedByKepsek: verified,
          catatanKepsek: catatan || item.catatanKepsek || '',
          verifiedAtKepsek: new Date().toISOString(),
          verifiedStatus: verified ? ('Verified' as const) : ('Pending' as const),
        };
      }
      return item;
    });
    const newState = { ...cur, version: (cur.version || 1) + 1, beritaAcaraList: updated };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Supervisi Disimpan', verified ? 'Berita Acara diverifikasi oleh Kepala Sekolah.' : 'Catatan supervisi disimpan.', 'success');
    syncStateToServer(newState);
    return true;
  };

  const saveSupervisiCatatan = async (item: SupervisiCatatan): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const list = cur.supervisiCatatanList || [];
    const existingIdx = list.findIndex((s) => s.id === item.id);
    let updated: SupervisiCatatan[];
    if (existingIdx >= 0) {
      updated = list.map((s, idx) => (idx === existingIdx ? item : s));
    } else {
      updated = [item, ...list];
    }
    const newState = { ...cur, version: (cur.version || 1) + 1, supervisiCatatanList: updated };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Catatan Disimpan', 'Catatan supervisi Kepala Sekolah berhasil diperbarui.', 'success');
    syncStateToServer(newState);
    return true;
  };

  const deleteSupervisiCatatan = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const list = cur.supervisiCatatanList || [];
    const updated = list.filter((s) => s.id !== id);
    const delSet = new Set<string>(Array.isArray(cur.deletedIds) ? cur.deletedIds : []);
    delSet.add(id);
    const newState = { ...cur, version: (cur.version || 1) + 1, supervisiCatatanList: updated, deletedIds: Array.from(delSet) };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Catatan Dihapus', 'Catatan supervisi berhasil dihapus.', 'info');
    syncStateToServer(newState);
    return true;
  };

  const saveCalendarEvent = async (event: CalendarEvent): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentEvents = cur.calendarEvents && cur.calendarEvents.length > 0 ? [...cur.calendarEvents] : [...DEFAULT_CALENDAR_EVENTS];
    const idx = currentEvents.findIndex((e) => e.id === event.id);
    if (idx >= 0) {
      currentEvents[idx] = { ...event, updatedAt: new Date().toISOString() };
    } else {
      const newEv = {
        ...event,
        id: event.id || `cal-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        createdAt: event.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      currentEvents.unshift(newEv);
    }
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      calendarEvents: currentEvents,
    };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Agenda Kalender Disimpan', `Agenda "${event.title}" berhasil diperbarui.`, 'success');
    syncStateToServer(newState);
    return true;
  };

  const deleteCalendarEvent = async (id: string, callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentEvents = cur.calendarEvents && cur.calendarEvents.length > 0 ? cur.calendarEvents : DEFAULT_CALENDAR_EVENTS;
    const updated = currentEvents.filter((e) => e.id !== id);
    const delSet = new Set<string>(Array.isArray(cur.deletedIds) ? cur.deletedIds : []);
    delSet.add(id);
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      calendarEvents: updated,
      deletedIds: Array.from(delSet),
    };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Agenda Dihapus', 'Agenda kalender berhasil dihapus.', 'info');
    if (callback) callback(true);
    syncStateToServer(newState);
    return true;
  };

  const toggleCalendarEventComplete = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentEvents = cur.calendarEvents && cur.calendarEvents.length > 0 ? [...cur.calendarEvents] : [...DEFAULT_CALENDAR_EVENTS];
    const idx = currentEvents.findIndex((e) => e.id === id);
    if (idx < 0) return false;
    const isNow = !currentEvents[idx].isCompleted;
    currentEvents[idx] = {
      ...currentEvents[idx],
      isCompleted: isNow,
      updatedAt: new Date().toISOString(),
    };
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      calendarEvents: currentEvents,
    };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast(
      isNow ? 'Agenda Selesai' : 'Status Aktif',
      `"${currentEvents[idx].title}" ${isNow ? 'telah ditandai selesai.' : 'diaktifkan kembali.'}`,
      'info'
    );
    syncStateToServer(newState);
    return true;
  };

  const saveCalendarEventsBatch = async (eventsToSave: CalendarEvent[]): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentEvents = cur.calendarEvents && cur.calendarEvents.length > 0 ? [...cur.calendarEvents] : [...DEFAULT_CALENDAR_EVENTS];
    eventsToSave.forEach((ev) => {
      const idx = currentEvents.findIndex((e) => e.id === ev.id);
      if (idx >= 0) {
        currentEvents[idx] = { ...ev, updatedAt: new Date().toISOString() };
      } else {
        currentEvents.push({
          ...ev,
          id: ev.id || `cal-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          createdAt: ev.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
    });
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      calendarEvents: currentEvents,
    };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Kalender Diperbarui', `${eventsToSave.length} agenda berhasil disinkronkan.`, 'success');
    syncStateToServer(newState);
    return true;
  };

  const saveAnnouncement = async (announcement: Announcement): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.announcements && cur.announcements.length > 0 ? [...cur.announcements] : [...DEFAULT_ANNOUNCEMENTS];
    const idx = currentList.findIndex((a) => a.id === announcement.id);
    if (idx >= 0) {
      currentList[idx] = { ...announcement, updatedAt: new Date().toISOString() };
    } else {
      const newAnc: Announcement = {
        ...announcement,
        id: announcement.id || `anc-${Date.now()}`,
        createdAt: announcement.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      currentList.unshift(newAnc);
    }
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      announcements: currentList,
    };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncStateToServer(newState);
    return true;
  };

  const deleteAnnouncement = async (id: string, callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.announcements && cur.announcements.length > 0 ? cur.announcements : DEFAULT_ANNOUNCEMENTS;
    const updated = currentList.filter((a) => a.id !== id);
    const delSet = new Set<string>(Array.isArray(cur.deletedIds) ? cur.deletedIds : []);
    delSet.add(id);
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      announcements: updated,
      deletedIds: Array.from(delSet),
    };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    if (callback) callback(true);
    syncStateToServer(newState);
    return true;
  };

  const toggleAnnouncementPin = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.announcements && cur.announcements.length > 0 ? [...cur.announcements] : [...DEFAULT_ANNOUNCEMENTS];
    const idx = currentList.findIndex((a) => a.id === id);
    if (idx < 0) return false;
    const nextPin = !currentList[idx].isPin;
    currentList[idx] = {
      ...currentList[idx],
      isPin: nextPin,
      updatedAt: new Date().toISOString(),
    };
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      announcements: currentList,
    };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast(
      nextPin ? 'Disematkan' : 'Sematan Dilepas',
      `Pengumuman "${currentList[idx].judul}" ${nextPin ? 'disematkan di bagian atas dashboard.' : 'dilepas dari sematan.'}`,
      'info'
    );
    syncStateToServer(newState);
    return true;
  };

  const toggleAnnouncementActive = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.announcements && cur.announcements.length > 0 ? [...cur.announcements] : [...DEFAULT_ANNOUNCEMENTS];
    const idx = currentList.findIndex((a) => a.id === id);
    if (idx < 0) return false;
    const nextActive = !currentList[idx].isActive;
    currentList[idx] = {
      ...currentList[idx],
      isActive: nextActive,
      updatedAt: new Date().toISOString(),
    };
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      announcements: currentList,
    };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast(
      nextActive ? 'Disiarkan' : 'Disembunyikan',
      `Pengumuman "${currentList[idx].judul}" ${nextActive ? 'sekarang aktif disiarkan.' : 'disembunyikan dari dashboard.'}`,
      'info'
    );
    syncStateToServer(newState);
    return true;
  };

  const saveAIStudioPrompt = async (prompt: AIStudioPromptItem): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.aiStudioPrompts && cur.aiStudioPrompts.length > 0 ? [...cur.aiStudioPrompts] : [...DEFAULT_AISTUDIO_PROMPTS];
    const idx = currentList.findIndex((p) => p.id === prompt.id);
    if (idx >= 0) {
      currentList[idx] = { ...prompt, updatedAt: new Date().toISOString() };
    } else {
      const newPrompt: AIStudioPromptItem = {
        ...prompt,
        id: prompt.id || `prompt-${Date.now()}`,
        updatedAt: new Date().toISOString(),
      };
      currentList.unshift(newPrompt);
    }
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      aiStudioPrompts: currentList,
    };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Prompt AI Studio Disimpan!', `Konfigurasi System Prompt "${prompt.nama}" berhasil diperbarui.`, 'success');
    syncStateToServer(newState);
    return true;
  };

  const deleteAIStudioPrompt = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.aiStudioPrompts && cur.aiStudioPrompts.length > 0 ? cur.aiStudioPrompts : DEFAULT_AISTUDIO_PROMPTS;
    const updated = currentList.filter((p) => p.id !== id);
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      aiStudioPrompts: updated,
    };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Prompt Dihapus', 'Prompt sistem AI Studio berhasil dihapus.', 'info');
    syncStateToServer(newState);
    return true;
  };

  const resetAIStudioPromptsToDefault = async (): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      aiStudioPrompts: DEFAULT_AISTUDIO_PROMPTS,
    };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    showToast('Prompt Direset', 'Seluruh System Instructions AI Studio direset ke konfigurasi awal.', 'success');
    syncStateToServer(newState);
    return true;
  };

  const deleteBeritaAcaraBatch = async (ids: string[], callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const idSet = new Set(ids);
    const currentList = cur.beritaAcaraList || [];
    const updated = currentList.filter((b) => !idSet.has(b.id));
    const delSet = new Set<string>(Array.isArray(cur.deletedIds) ? cur.deletedIds : []);
    ids.forEach((id) => delSet.add(id));
    const newState = { ...cur, version: (cur.version || 1) + 1, beritaAcaraList: updated, deletedIds: Array.from(delSet) };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    await syncStateToServer(newState);
    showToast('Berita Acara Dihapus', `${ids.length} data Berita Acara berhasil dihapus.`, 'info');
    if (callback) callback(true);
    return true;
  };

  const resetAllData = async (): Promise<boolean> => {
    try {
      setLoading(true);

      // Purge local live proctor logs & CBT sessions
      try {
        await clearStoreCollection('exam_activity_logs');
        await clearStoreCollection('cbt_sessions');
      } catch (e) {
        console.warn('[AppContext] Local proctor purge skipped:', e);
      }

      // Purge local browser storage CBT drafts
      if (typeof window !== 'undefined') {
        try {
          const keysToRemove: string[] = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && (k.startsWith('simantri_cbt_') || k.startsWith('smantri_cbt_'))) {
              keysToRemove.push(k);
            }
          }
          keysToRemove.forEach((k) => localStorage.removeItem(k));
        } catch (e) {}
      }

      const res = await fetch('/api/state/reset', {
        method: 'POST',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      const parsed = await safeParseJsonResponse(res, 'server reset data');
      const json = parsed.data;
      if (parsed.ok && json?.success && json.data) {
        stateRef.current = json.data;
        setState(json.data);
        persistLocalState(json.data);
        syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
        showToast('Reset Selesai', 'Seluruh data sistem dan sesi live proktor berhasil dikosongkan ke 0.', 'success');
        return true;
      }
      showToast('Gagal Reset', parsed.error || json?.message || 'Server gagal mengosongkan data.', 'error');
      return false;
    } catch (err) {
      console.error('Reset failed:', err);
      showToast('Gagal Reset', 'Terjadi kesalahan saat mengosongkan data.', 'error');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const resetCorrectionData = async (): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    try {
      setLoading(true);
      
      // Clear submissions for all assessments to reset diagram bars, lines, and student grades to 0
      const updatedAssessments = (cur.assessments || []).map((a) => ({
        ...a,
        submissions: [],
      }));

      const newState = {
        ...cur,
        version: (cur.version || 1) + 1,
        assessments: updatedAssessments,
      };

      stateRef.current = newState;
      setState(newState);
      persistLocalState(newState);
      await syncStateToServer(newState, true, 'assessments', { explicitAction: true });
      showToast(
        'Koreksi & Grafik Direset!', 
        'Semua nilai siswa dan diagram progress berhasil dikosongkan ke 0. Anda siap memulai penilaian dari awal!', 
        'success'
      );
      return true;
    } catch (err) {
      console.error('Failed to reset submissions:', err);
      showToast('Gagal Reset', 'Terjadi kesalahan saat mengosongkan hasil koreksi.', 'error');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const cleanSystemGarbage = async (): Promise<boolean> => {
    try {
      setLoading(true);
      await forceCleanCacheAndResync({ preserveSession: true, reloadPage: false });
      try {
        const res = await fetch('/api/system/cleanup', { method: 'POST', cache: 'no-store' });
        const json = await res.json().catch(() => null);
        if (json && json.success && json.data) {
          stateRef.current = json.data;
          setState(json.data);
          persistLocalState(json.data);
        }
      } catch {}
      safeRemoveItem('smantri_pending_sync');
      safeRemoveItem('smantri_last_sync_error');
      webrtcSession.clearHistory();
      syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
      await refreshState(true, false, true);
      showToast(
        'Pembersihan Selesai',
        'Seluruh sampah cache browser, residu error, dan cache Service Worker berhasil dibersihkan secara aman.',
        'success'
      );
      return true;
    } catch (err) {
      console.error('System cleanup failed:', err);
      showToast('Gagal Membersihkan', 'Terjadi kesalahan saat membersihkan sampah sistem.', 'error');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const toggleTeacherOnlineStatus = async (teacherId: string): Promise<'online' | 'offline'> => {
    const cur = stateRef.current;
    if (!cur) return 'offline';
    const currentTeacher = (cur.teachers || []).find((t) => t.id === teacherId);
    const isCurrentlyOnline = isTeacherTrulyOnline(currentTeacher, currentUserRef.current);
    const nextStatus: 'online' | 'offline' = isCurrentlyOnline ? 'offline' : 'online';
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let targetTch: any = null;

    const updated = (cur.teachers || []).map((t) => {
      if (t.id === teacherId) {
        const effectiveMod = t.activeModule || 'sumatif';
        const effectiveAct = nextStatus === 'online'
          ? getActivityDescription(t.currentView || 'dashboard', t.activeAssessmentInfo, effectiveMod, t, cur)
          : undefined;

        const upd: Teacher = {
          ...t,
          status: nextStatus,
          lastActive: nowIso,
          lastHeartbeatAt: nowMs,
          manualOverride: nextStatus === 'online',
          ...(nextStatus === 'offline'
            ? { activeModule: undefined, currentView: undefined, currentActivity: undefined }
            : { activeModule: effectiveMod, currentActivity: effectiveAct }),
        };
        targetTch = upd;
        return upd;
      }
      return t;
    });
    const newState = { ...cur, version: (cur.version || 1) + 1, teachers: updated };
    stateRef.current = newState;
    setState(newState);
    if (currentUserRef.current && currentUserRef.current.id === teacherId && targetTch) {
      setCurrentUserState(targetTch);
      currentUserRef.current = targetTch;
    }
    persistLocalState(newState);

    syncChannelRef.current?.postMessage({
      type: 'TEACHER_PRESENCE_UPDATED',
      teacherId,
      status: nextStatus,
      module: targetTch?.activeModule,
      currentActivity: targetTch?.currentActivity,
      manualOverride: nextStatus === 'online',
      timestamp: nowIso,
    });

    publishTeacherPresence({
      teacherId,
      status: nextStatus,
      activeModule: nextStatus === 'online' ? (targetTch?.activeModule || 'sumatif') : undefined,
      currentView: targetTch?.currentView,
      currentActivity: targetTch?.currentActivity,
      manualOverride: nextStatus === 'online',
    });

    await syncStateToServer(newState, true, 'teachers');
    return nextStatus;
  };

  const setTeachersStatusBatch = async (teacherIds: string[], targetStatus: 'online' | 'offline'): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !teacherIds || teacherIds.length === 0) return false;
    const targetSet = new Set(teacherIds);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const updated = (cur.teachers || []).map((t) => {
      if (targetSet.has(t.id)) {
        const effectiveMod = t.activeModule || 'sumatif';
        const effectiveAct = targetStatus === 'online'
          ? getActivityDescription(t.currentView || 'dashboard', t.activeAssessmentInfo, effectiveMod, t, cur)
          : undefined;

        return {
          ...t,
          status: targetStatus,
          lastActive: nowIso,
          lastHeartbeatAt: nowMs,
          manualOverride: targetStatus === 'online',
          ...(targetStatus === 'offline'
            ? { activeModule: undefined, currentView: undefined, currentActivity: undefined }
            : { activeModule: effectiveMod, currentActivity: effectiveAct }),
        };
      }
      return t;
    });
    const newState = { ...cur, version: (cur.version || 1) + 1, teachers: updated };
    stateRef.current = newState;
    setState(newState);
    if (currentUserRef.current && targetSet.has(currentUserRef.current.id)) {
      const updatedSelf = updated.find((t) => t.id === currentUserRef.current!.id);
      if (updatedSelf) {
        setCurrentUserState(updatedSelf);
        currentUserRef.current = updatedSelf;
      }
    }
    persistLocalState(newState);

    updated.forEach((t) => {
      if (!targetSet.has(t.id)) return;
      syncChannelRef.current?.postMessage({
        type: 'TEACHER_PRESENCE_UPDATED',
        teacherId: t.id,
        status: targetStatus,
        module: t.activeModule,
        currentActivity: t.currentActivity,
        manualOverride: targetStatus === 'online',
        timestamp: nowIso,
      });
      publishTeacherPresence({
        teacherId: t.id,
        status: targetStatus,
        activeModule: targetStatus === 'online' ? (t.activeModule || 'sumatif') : undefined,
        currentView: t.currentView,
        currentActivity: t.currentActivity,
        manualOverride: targetStatus === 'online',
      });
    });

    await syncStateToServer(newState, true, 'teachers');
    return true;
  };

  const simulateTeacherSession = async (
    teacherId: string,
    action: 'login' | 'login-sumatif' | 'switch_module' | 'switch-module' | 'logout',
    moduleParam?: string,
    customActivity?: string
  ): Promise<void> => {
    const cur = stateRef.current;
    if (!cur || !Array.isArray(cur.teachers)) return;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const targetTeacher = cur.teachers.find((t) => t.id === teacherId);
    if (!targetTeacher) return;

    let updatedTeachers = cur.teachers;
    if (action === 'login' || action === 'login-sumatif') {
      const teacherMapel = targetTeacher.mataPelajaran?.[0] || 'Umum';
      const targetAsm = (cur.assessments || []).find(
        (a) => a.guruId === teacherId || a.guruPengampu === targetTeacher.nama || a.mataPelajaran === teacherMapel
      );
      const asmInfo = targetAsm ? `${targetAsm.mataPelajaran} • Kelas ${targetAsm.kelas} (${targetAsm.jenis})` : undefined;
      const act = customActivity || `Sedang Mengoreksi Draf Jawaban & Nilai Siswa (${asmInfo || teacherMapel})`;
      const mod = (moduleParam as any) || 'sumatif';

      updatedTeachers = cur.teachers.map((t) => {
        if (t.id === teacherId) {
          return {
            ...t,
            status: 'online' as const,
            hasLoggedIn: true,
            lastLogin: nowIso,
            lastActive: nowIso,
            lastHeartbeatAt: nowMs,
            manualOverride: true,
            activeModule: mod,
            currentView: 'mass-grading',
            activeAssessmentId: targetAsm?.id,
            activeAssessmentInfo: asmInfo,
            currentActivity: act,
          };
        }
        return t;
      });

      syncChannelRef.current?.postMessage({
        type: 'TEACHER_LOGGED_IN',
        teacherId,
        status: 'online',
        module: mod,
        view: 'mass-grading',
        currentActivity: act,
        manualOverride: true,
        timestamp: nowIso,
      });

      publishTeacherPresence({
        teacherId,
        status: 'online',
        activeModule: mod,
        currentView: 'mass-grading',
        currentActivity: act,
        activeAssessmentId: targetAsm?.id,
        activeAssessmentInfo: asmInfo,
        manualOverride: true,
      });

      showToast(
        'Sesi Guru Terhubung Real-Time',
        `Akun "${targetTeacher.nama}" berhasil login dan terdeteksi aktif di Modul Asesmen & Draf.`,
        'success'
      );
    } else if (action === 'switch_module' || action === 'switch-module') {
      const nextMod = moduleParam || 'portal';
      const nextAct = `Beralih ke Modul ${nextMod.toUpperCase()}`;
      const nextView = nextMod === 'portal' ? 'portal' : 'dashboard';
      updatedTeachers = cur.teachers.map((t) => {
        if (t.id === teacherId) {
          return {
            ...t,
            status: 'online' as const,
            activeModule: nextMod,
            currentView: nextView,
            lastActive: nowIso,
            lastHeartbeatAt: nowMs,
            manualOverride: true,
            currentActivity: nextAct,
          };
        }
        return t;
      });

      syncChannelRef.current?.postMessage({
        type: 'TEACHER_MODULE_CHANGED',
        teacherId,
        status: 'online',
        module: nextMod,
        view: nextView,
        currentActivity: nextAct,
        manualOverride: true,
        timestamp: nowIso,
      });

      publishTeacherPresence({
        teacherId,
        status: 'online',
        activeModule: nextMod,
        currentView: nextView,
        currentActivity: nextAct,
        manualOverride: true,
      });

      showToast(
        'Akun Guru Berpindah Modul',
        `Akun "${targetTeacher.nama}" berpindah ke Modul ${nextMod.toUpperCase()}. Akun otomatis keluar dari Monitor Real-Time.`,
        'info'
      );
    } else if (action === 'logout') {
      updatedTeachers = cur.teachers.map((t) => {
        if (t.id === teacherId) {
          return {
            ...t,
            status: 'offline' as const,
            activeModule: undefined,
            currentView: undefined,
            currentActivity: undefined,
            lastActive: nowIso,
            lastHeartbeatAt: nowMs,
            manualOverride: false,
          };
        }
        return t;
      });

      syncChannelRef.current?.postMessage({
        type: 'TEACHER_LOGGED_OUT',
        teacherId,
        status: 'offline',
        timestamp: nowIso,
      });

      publishTeacherPresence({
        teacherId,
        status: 'offline',
        manualOverride: false,
      });

      showToast(
        'Akun Guru Logout',
        `Akun "${targetTeacher.nama}" telah logout. Sesi berakhir dan akun hilang dari monitor.`,
        'info'
      );
    }

    const newState = { ...cur, version: (cur.version || 1) + 1, teachers: updatedTeachers };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({
      type: 'SIMULATE_TEACHER_SESSION',
      teacherId,
      action,
      timestamp: nowIso,
    });
    await syncStateToServer(newState, true, 'teachers');
  };

  const saveBKProfile = async (profile: BKProfile): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.bkProfiles || [];
    let updated = [...currentList];
    const idx = updated.findIndex((p) => p.id === profile.id || (p.studentId && p.studentId === profile.studentId));
    if (idx >= 0) {
      updated[idx] = {
        ...updated[idx],
        ...profile,
        updatedAt: profile.updatedAt || new Date().toISOString().split('T')[0],
      };
    } else {
      const newProf: BKProfile = {
        ...profile,
        id: profile.id || `bk-prof-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        updatedAt: profile.updatedAt || new Date().toISOString().split('T')[0],
      };
      updated.unshift(newProf);
    }
    const newState: AppState = { ...cur, version: (cur.version || 1) + 1, bkProfiles: updated };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast('Profil Siswa Tersimpan', `Data potensi & minat bakat untuk ${profile.studentName || 'peserta didik'} berhasil disimpan.`, 'success');
    syncStateToServer(newState);
    return true;
  };

  const deleteBKProfile = async (id: string, callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.bkProfiles || [];
    const updated = currentList.filter((p) => p.id !== id);
    const delSet = new Set<string>(Array.isArray(cur.deletedIds) ? cur.deletedIds : []);
    delSet.add(id);
    const newState: AppState = { ...cur, version: (cur.version || 1) + 1, bkProfiles: updated, deletedIds: Array.from(delSet) };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast('Profil Dihapus', 'Data profil potensi siswa berhasil dihapus.', 'info');
    if (callback) callback(true);
    syncStateToServer(newState);
    return true;
  };

  const saveBKEmotionLog = async (log: BKEmotionLog): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.bkEmotionLogs || [];
    let updated = [...currentList];
    const idx = updated.findIndex((e) => e.id === log.id);
    if (idx >= 0) {
      updated[idx] = { ...updated[idx], ...log };
    } else {
      const newLog: BKEmotionLog = {
        ...log,
        id: log.id || `bk-emo-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        createdAt: log.createdAt || new Date().toISOString(),
      };
      updated.unshift(newLog);
    }
    const newState: AppState = { ...cur, version: (cur.version || 1) + 1, bkEmotionLogs: updated };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast('Jurnal Emosi Tersimpan', `Check-in emosi ${log.studentName || 'siswa'} (${log.emotionCategory}) berhasil dicatat.`, 'success');
    syncStateToServer(newState);
    return true;
  };

  const deleteBKEmotionLog = async (id: string, callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.bkEmotionLogs || [];
    const updated = currentList.filter((e) => e.id !== id);
    const delSet = new Set<string>(Array.isArray(cur.deletedIds) ? cur.deletedIds : []);
    delSet.add(id);
    const newState: AppState = { ...cur, version: (cur.version || 1) + 1, bkEmotionLogs: updated, deletedIds: Array.from(delSet) };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast('Log Emosi Dihapus', 'Catatan emosi berhasil dihapus.', 'info');
    if (callback) callback(true);
    syncStateToServer(newState);
    return true;
  };

  const saveBKReferral = async (referral: BKReferral): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.bkReferrals || [];
    let updated = [...currentList];
    const idx = updated.findIndex((r) => r.id === referral.id);
    if (idx >= 0) {
      updated[idx] = { ...updated[idx], ...referral };
    } else {
      const newRef: BKReferral = {
        ...referral,
        id: referral.id || `bk-ref-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        createdAt: referral.createdAt || new Date().toISOString().split('T')[0],
      };
      updated.unshift(newRef);
    }
    const newState: AppState = { ...cur, version: (cur.version || 1) + 1, bkReferrals: updated };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast('Tiket Rujukan Tersimpan', `Tiket rujukan ${referral.studentName || 'siswa'} berhasil disimpan.`, 'success');
    syncStateToServer(newState);
    return true;
  };

  const deleteBKReferral = async (id: string, callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.bkReferrals || [];
    const updated = currentList.filter((r) => r.id !== id);
    const delSet = new Set<string>(Array.isArray(cur.deletedIds) ? cur.deletedIds : []);
    delSet.add(id);
    const newState: AppState = { ...cur, version: (cur.version || 1) + 1, bkReferrals: updated, deletedIds: Array.from(delSet) };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast('Rujukan Dihapus', 'Tiket rujukan kasus berhasil dihapus.', 'info');
    if (callback) callback(true);
    syncStateToServer(newState);
    return true;
  };

  const saveBKCounselingLog = async (counseling: BKCounselingLog): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.bkCounselingLogs || [];
    let updated = [...currentList];
    const idx = updated.findIndex((c) => c.id === counseling.id);
    if (idx >= 0) {
      updated[idx] = { ...updated[idx], ...counseling };
    } else {
      const newCs: BKCounselingLog = {
        ...counseling,
        id: counseling.id || `bk-cs-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        createdAt: counseling.createdAt || new Date().toISOString().split('T')[0],
      };
      updated.unshift(newCs);
    }
    const newState: AppState = { ...cur, version: (cur.version || 1) + 1, bkCounselingLogs: updated };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast('Sesi Konseling Tersimpan', `Catatan konseling & resiliensi ${counseling.studentName || 'siswa'} berhasil disimpan.`, 'success');
    syncStateToServer(newState);
    return true;
  };

  const deleteBKCounselingLog = async (id: string, callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.bkCounselingLogs || [];
    const updated = currentList.filter((c) => c.id !== id);
    const delSet = new Set<string>(Array.isArray(cur.deletedIds) ? cur.deletedIds : []);
    delSet.add(id);
    const newState: AppState = { ...cur, version: (cur.version || 1) + 1, bkCounselingLogs: updated, deletedIds: Array.from(delSet) };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast('Log Konseling Dihapus', 'Catatan sesi konseling berhasil dihapus.', 'info');
    if (callback) callback(true);
    syncStateToServer(newState);
    return true;
  };

  const saveBKHabitLog = async (habit: BKHabitLog): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.bkHabitLogs || [];
    let updated = [...currentList];
    const idx = updated.findIndex((h) => h.id === habit.id || (h.studentId === habit.studentId && h.date === habit.date));
    if (idx >= 0) {
      updated[idx] = { ...updated[idx], ...habit };
    } else {
      const newHabit: BKHabitLog = {
        ...habit,
        id: habit.id || `bk-hbt-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      };
      updated.unshift(newHabit);
    }
    const newState: AppState = { ...cur, version: (cur.version || 1) + 1, bkHabitLogs: updated };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast('Habit Tracker Tersimpan', `Catatan pembiasaan 7 Karakter ${habit.studentName || 'siswa'} berhasil disimpan.`, 'success');
    syncStateToServer(newState);
    return true;
  };

  const deleteBKHabitLog = async (id: string, callback?: (success: boolean) => void): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const currentList = cur.bkHabitLogs || [];
    const updated = currentList.filter((h) => h.id !== id);
    const delSet = new Set<string>(Array.isArray(cur.deletedIds) ? cur.deletedIds : []);
    delSet.add(id);
    const newState: AppState = { ...cur, version: (cur.version || 1) + 1, bkHabitLogs: updated, deletedIds: Array.from(delSet) };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast('Habit Log Dihapus', 'Catatan habit tracker berhasil dihapus.', 'info');
    if (callback) callback(true);
    syncStateToServer(newState);
    return true;
  };

  const resetAllBKData = async (): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      bkProfiles: [],
      bkEmotionLogs: [],
      bkReferrals: [],
      bkCounselingLogs: [],
      bkHabitLogs: [],
    };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast(
      'Data BK Dimulai dari 0',
      'Seluruh data modul Bimbingan Konseling telah dikosongkan dan siap digunakan dari awal.',
      'info'
    );
    await syncStateToServer(newState, true, 'all', { explicitAction: true });
    return true;
  };

  // --- MANAJEMEN UJIAN METHODS ---
  const getRandom8DigitString = (): string => {
    return Math.floor(10000000 + Math.random() * 90000000).toString();
  };

  // Generator Token 6 Karakter Alfanumerik (Huruf Kapital & Angka tanpa O, I, 0, 1)
  const generateRandom6DigitToken = (): string => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let result = '';
    for (let i = 0; i < 6; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
  };

  const updateExamTokenConfig = async (tokenStr?: string, isEnabled?: boolean): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const todayStr = new Date().toISOString().split('T')[0];
    const prevConfig = cur.examManagement?.tokenConfig || {
      activeToken: generateRandom6DigitToken(),
      date: todayStr,
      isEnabled: true,
      generatedAt: new Date().toISOString(),
      gradeTokens: {
        X: { jenjang: 'X', token: generateRandom6DigitToken(), mapelAktif: 'Bahasa Indonesia', activeSession: 'Sesi 1', isActive: true, updatedAt: new Date().toISOString() },
        XI: { jenjang: 'XI', token: generateRandom6DigitToken(), mapelAktif: 'Bahasa Indonesia', activeSession: 'Sesi 1', isActive: true, updatedAt: new Date().toISOString() },
        XII: { jenjang: 'XII', token: generateRandom6DigitToken(), mapelAktif: 'Bahasa Indonesia', activeSession: 'Sesi 1', isActive: true, updatedAt: new Date().toISOString() },
      },
      history: [],
    };

    const newActiveToken = tokenStr ? tokenStr.trim().toUpperCase() : (prevConfig.activeToken || generateRandom6DigitToken());
    const newEnabled = isEnabled !== undefined ? isEnabled : prevConfig.isEnabled;

    const historyList = [...(prevConfig.history || [])];
    if (tokenStr && tokenStr.trim() !== prevConfig.activeToken) {
      historyList.unshift({
        date: todayStr,
        token: newActiveToken,
        jenjang: 'SEMUA',
        generatedBy: currentUser?.nama || 'Admin System',
      });
    }

    const updatedTokenConfig: ExamTokenConfig = {
      ...prevConfig,
      activeToken: newActiveToken,
      date: todayStr,
      isEnabled: newEnabled,
      generatedAt: new Date().toISOString(),
      history: historyList.slice(0, 30),
    };

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      examManagement: {
        ...(cur.examManagement || {}),
        tokenConfig: updatedTokenConfig,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast(
      'Token Ujian Diperbarui',
      `Token aktif: ${newActiveToken} (${newEnabled ? 'Aktif' : 'Nonaktif'})`,
      'success'
    );
    await syncStateToServer(newState);
    return true;
  };

  const updateGradeExamToken = async (
    jenjang: 'X' | 'XI' | 'XII',
    newToken?: string,
    extra?: { activeExamId?: string; mapelAktif?: string; activeSession?: string | number; isActive?: boolean }
  ): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const todayStr = new Date().toISOString().split('T')[0];
    const prevConfig = cur.examManagement?.tokenConfig || {
      activeToken: generateRandom6DigitToken(),
      date: todayStr,
      isEnabled: true,
      generatedAt: new Date().toISOString(),
      history: [],
    };

    const currentGradeTokens = prevConfig.gradeTokens || {
      X: { jenjang: 'X', token: generateRandom6DigitToken(), mapelAktif: 'Bahasa Indonesia', activeSession: 'Sesi 1', isActive: true, updatedAt: new Date().toISOString() },
      XI: { jenjang: 'XI', token: generateRandom6DigitToken(), mapelAktif: 'Bahasa Indonesia', activeSession: 'Sesi 1', isActive: true, updatedAt: new Date().toISOString() },
      XII: { jenjang: 'XII', token: generateRandom6DigitToken(), mapelAktif: 'Bahasa Indonesia', activeSession: 'Sesi 1', isActive: true, updatedAt: new Date().toISOString() },
    };

    const tokenToSet = newToken ? newToken.trim().toUpperCase() : generateRandom6DigitToken();
    const prevItem = currentGradeTokens[jenjang] || { jenjang, token: tokenToSet, isActive: true, updatedAt: new Date().toISOString() };

    const updatedGradeItem: GradeExamToken = {
      ...prevItem,
      token: tokenToSet,
      activeExamId: extra?.activeExamId !== undefined ? extra.activeExamId : prevItem.activeExamId,
      mapelAktif: extra?.mapelAktif !== undefined ? extra.mapelAktif : prevItem.mapelAktif,
      activeSession: extra?.activeSession !== undefined ? extra.activeSession : prevItem.activeSession,
      isActive: extra?.isActive !== undefined ? extra.isActive : prevItem.isActive,
      updatedAt: new Date().toISOString(),
    };

    const newGradeTokens = {
      ...currentGradeTokens,
      [jenjang]: updatedGradeItem,
    };

    const historyList = [...(prevConfig.history || [])];
    historyList.unshift({
      date: todayStr,
      token: tokenToSet,
      jenjang,
      generatedBy: currentUser?.nama || 'Proktor CBT',
    });

    const updatedTokenConfig: ExamTokenConfig = {
      ...prevConfig,
      date: todayStr,
      gradeTokens: newGradeTokens,
      history: historyList.slice(0, 30),
      generatedAt: new Date().toISOString(),
    };

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      examManagement: {
        ...(cur.examManagement || {}),
        tokenConfig: updatedTokenConfig,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast(
      `Token Kelas ${jenjang} Diperbarui`,
      `Token baru Kelas ${jenjang}: ${tokenToSet} (${updatedGradeItem.mapelAktif || 'Ujian Aktif'})`,
      'success'
    );
    await syncStateToServer(newState);
    return true;
  };

  const generateAllGradeTokens = async (): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const todayStr = new Date().toISOString().split('T')[0];
    const prevConfig = cur.examManagement?.tokenConfig;
    const currentGradeTokens = prevConfig?.gradeTokens;

    const tokenX = generateRandom6DigitToken();
    const tokenXI = generateRandom6DigitToken();
    const tokenXII = generateRandom6DigitToken();
    const nowIso = new Date().toISOString();

    const newGradeTokens: Record<'X' | 'XI' | 'XII', GradeExamToken> = {
      X: {
        jenjang: 'X',
        token: tokenX,
        mapelAktif: currentGradeTokens?.X?.mapelAktif || 'Bahasa Indonesia',
        activeSession: currentGradeTokens?.X?.activeSession || 'Sesi 1',
        isActive: currentGradeTokens?.X?.isActive ?? true,
        updatedAt: nowIso,
      },
      XI: {
        jenjang: 'XI',
        token: tokenXI,
        mapelAktif: currentGradeTokens?.XI?.mapelAktif || 'Bahasa Indonesia',
        activeSession: currentGradeTokens?.XI?.activeSession || 'Sesi 1',
        isActive: currentGradeTokens?.XI?.isActive ?? true,
        updatedAt: nowIso,
      },
      XII: {
        jenjang: 'XII',
        token: tokenXII,
        mapelAktif: currentGradeTokens?.XII?.mapelAktif || 'Bahasa Indonesia',
        activeSession: currentGradeTokens?.XII?.activeSession || 'Sesi 1',
        isActive: currentGradeTokens?.XII?.isActive ?? true,
        updatedAt: nowIso,
      },
    };

    const historyList = [...(prevConfig?.history || [])];
    historyList.unshift(
      { date: todayStr, token: tokenX, jenjang: 'X', generatedBy: currentUser?.nama || 'Proktor CBT' },
      { date: todayStr, token: tokenXI, jenjang: 'XI', generatedBy: currentUser?.nama || 'Proktor CBT' },
      { date: todayStr, token: tokenXII, jenjang: 'XII', generatedBy: currentUser?.nama || 'Proktor CBT' }
    );

    const updatedTokenConfig: ExamTokenConfig = {
      activeToken: tokenX,
      date: todayStr,
      isEnabled: true,
      gradeTokens: newGradeTokens,
      history: historyList.slice(0, 30),
      generatedAt: nowIso,
    };

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      examManagement: {
        ...(cur.examManagement || {}),
        tokenConfig: updatedTokenConfig,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast(
      'Semua Token Jenjang Diperbarui',
      `Kelas X: ${tokenX} | Kelas XI: ${tokenXI} | Kelas XII: ${tokenXII}`,
      'success'
    );
    await syncStateToServer(newState);
    return true;
  };

  const generateStudentExamCredentials = async (options?: { classFilter?: string; forceResetAll?: boolean; autoLock?: boolean }): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !Array.isArray(cur.students)) return false;

    const targetClass = options?.classFilter || 'ALL';
    const forceReset = options?.forceResetAll ?? true;
    const shouldLock = options?.autoLock ?? true;
    const nowIso = new Date().toISOString();
    const lockerName = currentUser?.nama || 'Admin/Operator/Proktor';

    const usedUsernames = new Set<string>();

    const updatedStudents = cur.students.map((std) => {
      if (targetClass !== 'ALL' && std.kelas !== targetClass) {
        if (std.examUsername) usedUsernames.add(std.examUsername);
        return std;
      }

      if (!forceReset && std.examUsername && std.examPassword) {
        usedUsernames.add(std.examUsername);
        return shouldLock
          ? {
              ...std,
              isLocked: true,
              lockedAt: std.lockedAt || nowIso,
              lockedBy: std.lockedBy || lockerName,
            }
          : std;
      }

      let newCode = getRandom8DigitString();
      while (usedUsernames.has(newCode)) {
        newCode = getRandom8DigitString();
      }
      usedUsernames.add(newCode);

      return {
        ...std,
        examUsername: newCode,
        examPassword: newCode,
        isLocked: shouldLock,
        lockedAt: shouldLock ? nowIso : std.lockedAt,
        lockedBy: shouldLock ? lockerName : std.lockedBy,
      };
    });

    const studentCredentials: StudentExamCredential[] = updatedStudents.map((s) => ({
      studentId: s.id,
      studentName: s.nama,
      nisn: s.nisn,
      kelas: s.kelas,
      examUsername: s.examUsername || getRandom8DigitString(),
      examPassword: s.examPassword || getRandom8DigitString(),
      isLocked: s.isLocked ?? shouldLock,
      lockedAt: s.lockedAt || (shouldLock ? nowIso : undefined),
      lockedBy: s.lockedBy || (shouldLock ? lockerName : undefined),
      loginStatus: 'Belum Login',
      lastResetAt: nowIso,
    }));

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      students: updatedStudents,
      examManagement: {
        ...(cur.examManagement || {}),
        studentCredentials,
        credentialsLocked: shouldLock,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast(
      'Kredensial CBT 8-Digit Terkunci & Permanen',
      `Berhasil meng-generate dan mengunci kredensial login CBT untuk ${targetClass === 'ALL' ? 'seluruh siswa' : `kelas ${targetClass}`}. Akun tersimpan permanen di database.`,
      'success'
    );
    await syncStateToServer(newState);
    return true;
  };

  const resetSingleStudentExamCredential = async (studentId: string): Promise<string> => {
    const cur = stateRef.current;
    if (!cur || !Array.isArray(cur.students)) return '';

    const newCode = getRandom8DigitString();
    const nowIso = new Date().toISOString();
    const lockerName = currentUser?.nama || 'Admin/Operator/Proktor';

    const updatedStudents = cur.students.map((s) => {
      if (s.id === studentId) {
        return {
          ...s,
          examUsername: newCode,
          examPassword: newCode,
          isLocked: true,
          lockedAt: nowIso,
          lockedBy: lockerName,
        };
      }
      return s;
    });

    const targetStudent = updatedStudents.find((s) => s.id === studentId);

    const credsList = (cur.examManagement?.studentCredentials || []).map((c) => {
      if (c.studentId === studentId) {
        return {
          ...c,
          examUsername: newCode,
          examPassword: newCode,
          isLocked: true,
          lockedAt: nowIso,
          lockedBy: lockerName,
          lastResetAt: nowIso,
        };
      }
      return c;
    });

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      students: updatedStudents,
      examManagement: {
        ...(cur.examManagement || {}),
        studentCredentials: credsList,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast(
      'Kredensial Siswa Di-reset & Dikunci',
      `Kredensial ${targetStudent?.nama || 'Siswa'}: Username/Password baru = ${newCode} (Tersimpan & Terkunci Permanen).`,
      'info'
    );
    await syncStateToServer(newState);
    return newCode;
  };

  const lockStudentExamCredentials = async (classFilter?: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !Array.isArray(cur.students)) return false;

    const targetClass = classFilter || 'ALL';
    const nowIso = new Date().toISOString();
    const lockerName = currentUser?.nama || 'Admin/Operator/Proktor';

    const updatedStudents = cur.students.map((s) => {
      if (targetClass !== 'ALL' && s.kelas !== targetClass) return s;
      const creds = getStudentCbtCredentials(s);
      return {
        ...s,
        examUsername: s.examUsername && s.examUsername.trim().length === 8 ? s.examUsername.trim() : creds.username,
        examPassword: s.examPassword && s.examPassword.trim().length >= 4 ? s.examPassword.trim() : creds.password,
        isLocked: true,
        lockedAt: nowIso,
        lockedBy: lockerName,
      };
    });

    const updatedCreds = updatedStudents.map((s) => {
      const existing = (cur.examManagement?.studentCredentials || []).find((c) => c.studentId === s.id);
      return {
        studentId: s.id,
        studentName: s.nama,
        nisn: s.nisn,
        kelas: s.kelas,
        examUsername: s.examUsername || getRandom8DigitString(),
        examPassword: s.examPassword || getRandom8DigitString(),
        isLocked: true,
        lockedAt: nowIso,
        lockedBy: lockerName,
        loginStatus: existing?.loginStatus || ('Belum Login' as const),
        lastResetAt: existing?.lastResetAt || nowIso,
      };
    });

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      students: updatedStudents,
      examManagement: {
        ...(cur.examManagement || {}),
        studentCredentials: updatedCreds,
        credentialsLocked: true,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast(
      'Akun CBT Siswa Dikunci Permanen',
      `Berhasil mengunci dan menyimpan kredensial login CBT untuk ${targetClass === 'ALL' ? 'seluruh siswa' : `kelas ${targetClass}`}. Akun tersimpan permanen dan terhubung ke Kartu Ujian.`,
      'success'
    );
    await syncStateToServer(newState);
    return true;
  };

  const unlockStudentExamCredentials = async (classFilter?: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !Array.isArray(cur.students)) return false;

    const targetClass = classFilter || 'ALL';

    const updatedStudents = cur.students.map((s) => {
      if (targetClass !== 'ALL' && s.kelas !== targetClass) return s;
      return {
        ...s,
        isLocked: false,
      };
    });

    const updatedCreds = (cur.examManagement?.studentCredentials || []).map((c) => {
      if (targetClass !== 'ALL' && c.kelas !== targetClass) return c;
      return {
        ...c,
        isLocked: false,
      };
    });

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      students: updatedStudents,
      examManagement: {
        ...(cur.examManagement || {}),
        studentCredentials: updatedCreds,
        credentialsLocked: false,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast(
      'Kunci Akun CBT Dibuka',
      `Status kunci kredensial untuk ${targetClass === 'ALL' ? 'seluruh siswa' : `kelas ${targetClass}`} telah dibuka untuk pengeditan.`,
      'info'
    );
    await syncStateToServer(newState);
    return true;
  };

  const updateSingleStudentCredential = async (
    studentId: string,
    newUsername: string,
    newPassword: string,
    lockAfterUpdate: boolean = true
  ): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !Array.isArray(cur.students)) return false;

    const nowIso = new Date().toISOString();
    const lockerName = currentUser?.nama || 'Admin Sistem';

    const updatedStudents = cur.students.map((s) => {
      if (s.id === studentId) {
        return {
          ...s,
          examUsername: newUsername.trim(),
          examPassword: newPassword.trim(),
          isLocked: lockAfterUpdate,
          lockedAt: lockAfterUpdate ? nowIso : s.lockedAt,
          lockedBy: lockAfterUpdate ? lockerName : s.lockedBy,
        };
      }
      return s;
    });

    const targetStudent = updatedStudents.find((s) => s.id === studentId);

    const credsList = (cur.examManagement?.studentCredentials || []).map((c) => {
      if (c.studentId === studentId) {
        return {
          ...c,
          examUsername: newUsername.trim(),
          examPassword: newPassword.trim(),
          isLocked: lockAfterUpdate,
          lockedAt: lockAfterUpdate ? nowIso : c.lockedAt,
          lockedBy: lockAfterUpdate ? lockerName : c.lockedBy,
          lastResetAt: nowIso,
        };
      }
      return c;
    });

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      students: updatedStudents,
      examManagement: {
        ...(cur.examManagement || {}),
        studentCredentials: credsList,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast(
      'Kredensial Siswa Diperbarui',
      `Akun ${targetStudent?.nama || 'Siswa'}: Username = ${newUsername} ${lockAfterUpdate ? '(Terkunci Permanen)' : ''}`,
      'success'
    );
    await syncStateToServer(newState);
    return true;
  };

  const updateStudentExamSessionStatus = async (
    studentId: string,
    status: 'Belum Login' | 'Sedang Mengerjakan' | 'Selesai' | 'Sesi Terkunci',
    examTitle?: string,
    score?: number
  ): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const existingCreds: StudentExamCredential[] = cur.examManagement?.studentCredentials || [];
    const index = existingCreds.findIndex((c) => c.studentId === studentId);

    const nowIso = new Date().toISOString();
    let updatedCreds: StudentExamCredential[];

    const mappedStatusUjian: 'BELUM' | 'MENGERJAKAN' | 'SELESAI' =
      status === 'Selesai'
        ? 'SELESAI'
        : status === 'Sedang Mengerjakan'
        ? 'MENGERJAKAN'
        : 'BELUM';

    if (index >= 0) {
      const existing = existingCreds[index];
      const updatedItem: StudentExamCredential = {
        ...existing,
        loginStatus: status,
        status_ujian: mappedStatusUjian,
        lastLoginAt: status === 'Sedang Mengerjakan' ? nowIso : existing.lastLoginAt,
        currentExamTitle: examTitle !== undefined ? examTitle : existing.currentExamTitle,
        score: score !== undefined ? score : existing.score,
        completedAt: status === 'Selesai' ? nowIso : existing.completedAt,
      };
      updatedCreds = [...existingCreds];
      updatedCreds[index] = updatedItem;
    } else {
      const student = (cur.students || []).find((s) => s.id === studentId);
      if (student) {
        const creds = getStudentCbtCredentials(student);
        const newItem: StudentExamCredential = {
          studentId: student.id,
          studentName: student.nama,
          nisn: student.nisn,
          kelas: student.kelas,
          examUsername: student.examUsername || creds.username,
          examPassword: student.examPassword || creds.password,
          loginStatus: status,
          status_ujian: mappedStatusUjian,
          lastLoginAt: status === 'Sedang Mengerjakan' ? nowIso : undefined,
          currentExamTitle: examTitle,
          score,
          completedAt: status === 'Selesai' ? nowIso : undefined,
        };
        updatedCreds = [newItem, ...existingCreds];
      } else {
        return false;
      }
    }

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      examManagement: {
        ...(cur.examManagement || {}),
        studentCredentials: updatedCreds,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    await syncStateToServer(newState);
    return true;
  };

  const resetStudentLoginSession = async (studentId: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const existingCreds = cur.examManagement?.studentCredentials || [];
    const student = (cur.students || []).find((s) => s.id === studentId);
    const updatedCreds = existingCreds.map((c) => {
      if (c.studentId === studentId) {
        return {
          ...c,
          loginStatus: 'Belum Login' as const,
          status_ujian: 'BELUM' as const,
          lastResetAt: new Date().toISOString(),
        };
      }
      return c;
    });

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      examManagement: {
        ...(cur.examManagement || {}),
        studentCredentials: updatedCreds,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast(
      'Sesi Login Siswa Di-reset',
      `Sesi CBT ${student?.nama || 'Siswa'} telah dibuka kunci. Siswa dapat login kembali.`,
      'info'
    );
    await syncStateToServer(newState);
    return true;
  };

  const saveExamSchedule = async (schedule: ExamSchedule): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const existingSchedules = cur.examManagement?.schedules || [];
    const index = existingSchedules.findIndex((s) => s.id === schedule.id);

    let updatedSchedules: ExamSchedule[];
    if (index >= 0) {
      updatedSchedules = [...existingSchedules];
      updatedSchedules[index] = schedule;
    } else {
      updatedSchedules = [schedule, ...existingSchedules];
    }

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      examManagement: {
        ...(cur.examManagement || {}),
        schedules: updatedSchedules,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast('Jadwal Ujian Tersimpan', `Jadwal ${schedule.title} berhasil diperbarui.`, 'success');
    await syncStateToServer(newState, false, 'examManagement');
    return true;
  };

  const deleteExamSchedule = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const updatedSchedules = (cur.examManagement?.schedules || []).filter((s) => s.id !== id);

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      examManagement: {
        ...(cur.examManagement || {}),
        schedules: updatedSchedules,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast('Jadwal Dihapus', 'Jadwal pelaksanaan ujian telah dihapus.', 'info');
    await syncStateToServer(newState, false, 'examManagement');
    return true;
  };

  const saveTeacherExamAssignment = async (assignment: TeacherExamAssignment): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const existingAssignments = cur.examManagement?.teacherAssignments || [];
    const index = existingAssignments.findIndex((a) => a.id === assignment.id);

    let updatedAssignments: TeacherExamAssignment[];
    if (index >= 0) {
      updatedAssignments = [...existingAssignments];
      updatedAssignments[index] = assignment;
    } else {
      updatedAssignments = [assignment, ...existingAssignments];
    }

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      examManagement: {
        ...(cur.examManagement || {}),
        teacherAssignments: updatedAssignments,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    const currentNotifs = cur.notifications || [];
    let updatedNotifs = [...currentNotifs];

    if (index < 0) {
      // Penugasan Soal Baru
      updatedNotifs.unshift({
        id: `notif-asgn-${assignment.id}-${Date.now()}`,
        recipientId: assignment.teacherId,
        recipientRole: 'guru',
        category: 'penugasan_baru',
        title: 'Penugasan Paket Soal Baru',
        message: `Anda ditugaskan menyusun paket soal ${assignment.subjectName} (${assignment.category}) target ${assignment.targetQuestions} butir soal. Batas waktu: ${assignment.dueDate}.`,
        targetModule: 'sumatif',
        targetView: 'assessments',
        targetId: assignment.id,
        read: false,
        createdAt: new Date().toISOString(),
        priority: 'high',
        senderName: 'Admin / Operator',
        senderRole: 'admin',
      });
    } else {
      const oldAsgn = existingAssignments[index];
      if (assignment.status === 'Telah Diverifikasi' && oldAsgn?.status !== 'Telah Diverifikasi') {
        updatedNotifs.unshift({
          id: `notif-vld-${assignment.id}-${Date.now()}`,
          recipientId: assignment.teacherId,
          recipientRole: 'guru',
          category: 'validasi_revisi',
          title: 'Paket Soal Disetujui (Approved)',
          message: `Selamat, paket soal ${assignment.subjectName} (${assignment.category}) Anda telah disetujui & diverifikasi oleh Admin/Kurikulum.`,
          targetModule: 'sumatif',
          targetView: 'assessments',
          targetId: assignment.id,
          read: false,
          createdAt: new Date().toISOString(),
          priority: 'normal',
          senderName: 'Admin / Kurikulum',
          senderRole: 'admin',
        });
      } else if (assignment.status === 'Sedang Digarap' && assignment.validationNotes && assignment.validationNotes !== oldAsgn?.validationNotes) {
        updatedNotifs.unshift({
          id: `notif-rev-${assignment.id}-${Date.now()}`,
          recipientId: assignment.teacherId,
          recipientRole: 'guru',
          category: 'validasi_revisi',
          title: 'Catatan Revisi Paket Soal',
          message: `Paket soal ${assignment.subjectName} (${assignment.category}) memerlukan revisi: "${assignment.validationNotes}".`,
          targetModule: 'sumatif',
          targetView: 'assessments',
          targetId: assignment.id,
          read: false,
          createdAt: new Date().toISOString(),
          priority: 'high',
          senderName: 'Admin / Kurikulum',
          senderRole: 'admin',
        });
      } else if (assignment.status === 'Selesai Digarap' && oldAsgn?.status !== 'Selesai Digarap') {
        updatedNotifs.unshift({
          id: `notif-done-${assignment.id}-${Date.now()}`,
          recipientId: 'ROLE_ADMIN',
          recipientRole: 'admin',
          category: 'tugas_selesai',
          title: 'Penyelesaian Tugas Soal',
          message: `Guru ${assignment.teacherName} telah menyelesaikan 100% target butir soal (${assignment.targetQuestions} butir) untuk ${assignment.subjectName} (${assignment.category}). Siap diverifikasi.`,
          targetModule: 'manajemen-ujian',
          targetView: 'exam-assignments',
          targetId: assignment.id,
          read: false,
          createdAt: new Date().toISOString(),
          priority: 'high',
          senderName: assignment.teacherName,
          senderRole: 'guru',
        });
      }
    }

    newState.notifications = updatedNotifs.slice(0, 150);
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);

    showToast('Penugasan Guru Tersimpan', `Penggarapan soal ${assignment.subjectName} oleh ${assignment.teacherName} diperbarui.`, 'success');
    await syncStateToServer(newState);
    return true;
  };

  const deleteTeacherExamAssignment = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const updatedAssignments = (cur.examManagement?.teacherAssignments || []).filter((a) => a.id !== id);

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      examManagement: {
        ...(cur.examManagement || {}),
        teacherAssignments: updatedAssignments,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast('Penugasan Dihapus', 'Penugasan penggarapan soal guru telah dihapus.', 'info');
    await syncStateToServer(newState);
    return true;
  };

  const setActiveExamSession = async (
    activeType: 'SEMUA' | 'ASTS' | 'ASAS' | 'DSMART' | 'Olimpiade' | 'SIMULASI',
    activeName?: string,
    activeNote?: string
  ): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const resolvedName =
      activeName ||
      (activeType === 'Olimpiade'
        ? 'Seleksi OSN / Olimpiade Sains'
        : activeType === 'DSMART'
        ? "Simulasi D'SMART Lampung (4 Instrumen)"
        : activeType === 'ASTS'
        ? 'Asesmen Sumatif Tengah Semester (ASTS)'
        : activeType === 'ASAS'
        ? 'Asesmen Sumatif Akhir Semester (ASAS)'
        : activeType === 'SIMULASI'
        ? 'Simulasi & Latihan Ujian CBT'
        : 'Semua Jenis Ujian CBT');

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      examManagement: {
        ...(cur.examManagement || {}),
        activeExamType: activeType,
        activeExamName: resolvedName,
        activeExamNote: activeNote !== undefined ? activeNote : cur.examManagement?.activeExamNote,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast(
      'Sesi Ujian CBT Diperbarui',
      `Jenis ujian aktif saat ini ditetapkan ke: ${resolvedName}.`,
      'success'
    );
    await syncStateToServer(newState);
    return true;
  };

  const toggleDisabledExamType = async (type: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const currentDisabled = cur.examManagement?.disabledExamTypes || [];
    const isCurrentlyDisabled = currentDisabled.includes(type);

    let updatedDisabled: string[];
    if (isCurrentlyDisabled) {
      updatedDisabled = currentDisabled.filter((t) => t !== type);
    } else {
      updatedDisabled = [...currentDisabled, type];
    }

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      examManagement: {
        ...(cur.examManagement || {}),
        disabledExamTypes: updatedDisabled,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast(
      isCurrentlyDisabled ? `Jenis Ujian ${type} DIAKTIFKAN` : `Jenis Ujian ${type} DINONAKTIFKAN`,
      isCurrentlyDisabled
        ? `Jenis Ujian ${type} kini dapat diakses oleh peserta didik.`
        : `Peserta didik tidak dapat memilih ujian ${type} saat login.`,
      isCurrentlyDisabled ? 'success' : 'warning'
    );
    await syncStateToServer(newState);
    return true;
  };

  const toggleAllExamsDisabled = async (disabled: boolean): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      examManagement: {
        ...(cur.examManagement || {}),
        allExamsDisabled: disabled,
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast(
      disabled ? 'Semua Ujian Dinonaktifkan' : 'Semua Ujian Diaktifkan',
      disabled
        ? "Siswa yang login hari ini akan melihat status 'TIDAK ADA UJIAN UNTUK HARI INI'."
        : 'Siswa kini dapat memilih modul ujian CBT yang tersedia.',
      disabled ? 'warning' : 'success'
    );
    await syncStateToServer(newState);
    return true;
  };

  const updateExamManagementState = async (
    updater:
      | import('../types').ExamManagementState
      | ((prev: import('../types').ExamManagementState) => import('../types').ExamManagementState)
  ): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const prevExam = cur.examManagement || {};
    const updatedExam = typeof updater === 'function' ? updater(prevExam) : updater;
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      examManagement: updatedExam,
    };
    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    await syncStateToServer(newState, false, 'examManagement');
    return true;
  };

  const saveLitNumRecordsBatch = async (records: LitNumRecord[]): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !records || records.length === 0) return false;

    const existing = cur.litnumRecords || [];
    const cleanCanonical = (str: string) => (str || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const matcher = createMasterStudentMatcher(cur.students || [], cur.classes || []);

    const updated = [...existing];
    let insertedCount = 0;
    let updatedCount = 0;

    records.forEach((rawNewRec) => {
      const m = matcher.matchStudent({
        studentId: rawNewRec.studentId,
        studentName: rawNewRec.studentName,
        kelas: rawNewRec.kelas,
      });
      const newRec: LitNumRecord =
        m.matched && m.student
          ? {
              ...rawNewRec,
              studentId: m.student.id,
              studentName: m.student.nama,
              kelas: m.student.kelas,
            }
          : rawNewRec;

      const existingIdx = updated.findIndex((r) => {
        if (r.id === newRec.id) return true;
        const rMatch = matcher.matchStudent({
          studentId: r.studentId,
          studentName: r.studentName,
          kelas: r.kelas,
        });
        const rCanonId = rMatch.matched && rMatch.student ? rMatch.student.id : r.studentId;
        const nCanonId = m.matched && m.student ? m.student.id : newRec.studentId;
        const matchesStudent =
          (rCanonId && nCanonId && rCanonId === nCanonId && !rCanonId.startsWith('st-unmatched')) ||
          cleanCanonical(r.studentName) === cleanCanonical(newRec.studentName);
        return matchesStudent && r.type === newRec.type && r.date === newRec.date;
      });

      if (existingIdx >= 0) {
        const oldRec = updated[existingIdx];
        const bestScore = Math.max(oldRec.score, newRec.score);
        updated[existingIdx] = {
          ...oldRec,
          ...newRec,
          id: oldRec.id,
          score: bestScore,
          notes: `${oldRec.notes || ''} [Anti-Ganda: Skor Terbaik ${bestScore}]`.trim(),
        };
        updatedCount++;
      } else {
        updated.push(newRec);
        insertedCount++;
      }
    });

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      litnumRecords: updated,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    showToast(
      'Data Literasi & Numerasi Disimpan',
      `Berhasil memproses ${records.length} data: ${insertedCount} data baru ditambahkan, ${updatedCount} data diperbarui rapi bebas duplikasi.`,
      'success'
    );
    await syncStateToServer(newState);
    return true;
  };

  const deleteLitNumRecord = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const updated = (cur.litnumRecords || []).filter((r) => r.id !== id);

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      litnumRecords: updated,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    showToast('Data Dihapus', 'Data hasil literasi/numerasi telah dihapus.', 'info');
    await syncStateToServer(newState);
    return true;
  };

  const handleSaveDraftReview = async (item: {
    id: string;
    examType: 'CBT_REGULER' | 'CBT_LITNUM';
    reviewNotes: string;
    assessmentId?: string;
  }): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    if (item.examType === 'CBT_REGULER') {
      const assessments = [...(cur.assessments || [])];
      let targetAsmIdx = -1;
      let targetSubIdx = -1;

      if (item.assessmentId) {
        targetAsmIdx = assessments.findIndex((a) => a.id === item.assessmentId);
        if (targetAsmIdx >= 0) {
          targetSubIdx = (assessments[targetAsmIdx].submissions || []).findIndex(
            (s) => s.id === item.id
          );
        }
      }

      if (targetAsmIdx === -1) {
        for (let i = 0; i < assessments.length; i++) {
          const sIdx = (assessments[i].submissions || []).findIndex((s) => s.id === item.id);
          if (sIdx >= 0) {
            targetAsmIdx = i;
            targetSubIdx = sIdx;
            break;
          }
        }
      }

      if (targetAsmIdx >= 0 && targetSubIdx >= 0) {
        const asm = { ...assessments[targetAsmIdx] };
        const subs = [...(asm.submissions || [])];
        subs[targetSubIdx] = {
          ...subs[targetSubIdx],
          reviewNotes: item.reviewNotes,
          status: 'draft',
        };
        asm.submissions = subs;
        assessments[targetAsmIdx] = asm;

        const newState: AppState = {
          ...cur,
          version: (cur.version || 1) + 1,
          assessments,
        };
        stateRef.current = newState;
        setState(newState);
        persistLocalState(newState);
        syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
        showToast('Draf Tinjauan Disimpan', 'Catatan tinjauan telah disimpan sementara sebagai Draf.', 'info');
        await syncStateToServer(newState);
        return true;
      }
    } else {
      // CBT_LITNUM
      const litRecords = [...(cur.litnumRecords || [])];
      const rIdx = litRecords.findIndex((r) => r.id === item.id);
      if (rIdx >= 0) {
        litRecords[rIdx] = {
          ...litRecords[rIdx],
          reviewNotes: item.reviewNotes,
          status: 'draft',
        };

        const newState: AppState = {
          ...cur,
          version: (cur.version || 1) + 1,
          litnumRecords: litRecords,
        };
        stateRef.current = newState;
        setState(newState);
        persistLocalState(newState);
        syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
        showToast('Draf Tinjauan Disimpan', 'Catatan tinjauan LitNum telah disimpan sementara sebagai Draf.', 'info');
        await syncStateToServer(newState);
        return true;
      }
    }
    return false;
  };

  const handleFinalizeExamScores = async (
    items: Array<{ id: string; examType: 'CBT_REGULER' | 'CBT_LITNUM'; assessmentId?: string }>,
    reviewerName: string,
    reviewerRole: 'admin' | 'operator' | 'proktor'
  ): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !items || items.length === 0) return false;

    const nowIso = new Date().toISOString();
    let updatedAssessments = [...(cur.assessments || [])];
    let updatedLitRecords = [...(cur.litnumRecords || [])];
    let finalizedCount = 0;

    items.forEach((item) => {
      if (item.examType === 'CBT_REGULER') {
        let asmIdx = -1;
        let subIdx = -1;
        if (item.assessmentId) {
          asmIdx = updatedAssessments.findIndex((a) => a.id === item.assessmentId);
          if (asmIdx >= 0) {
            subIdx = (updatedAssessments[asmIdx].submissions || []).findIndex((s) => s.id === item.id);
          }
        }
        if (asmIdx === -1) {
          for (let i = 0; i < updatedAssessments.length; i++) {
            const sIdx = (updatedAssessments[i].submissions || []).findIndex((s) => s.id === item.id);
            if (sIdx >= 0) {
              asmIdx = i;
              subIdx = sIdx;
              break;
            }
          }
        }

        if (asmIdx >= 0 && subIdx >= 0) {
          const asm = { ...updatedAssessments[asmIdx] };
          const subs = [...(asm.submissions || [])];
          subs[subIdx] = {
            ...subs[subIdx],
            status: 'final',
            isLocked: true,
            reviewedBy: reviewerName,
            reviewerRole,
            finalizedAt: nowIso,
            statusKoreksi: 'Final / Terverifikasi Proktor',
          };
          asm.submissions = subs;
          updatedAssessments[asmIdx] = asm;
          finalizedCount++;
        }
      } else {
        // CBT_LITNUM
        const rIdx = updatedLitRecords.findIndex((r) => r.id === item.id);
        if (rIdx >= 0) {
          updatedLitRecords[rIdx] = {
            ...updatedLitRecords[rIdx],
            status: 'final',
            isLocked: true,
            reviewedBy: reviewerName,
            reviewerRole,
            finalizedAt: nowIso,
          };
          finalizedCount++;
        }
      }
    });

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      assessments: updatedAssessments,
      litnumRecords: updatedLitRecords,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });
    showToast(
      'Nilai Berhasil Difinalisasi!',
      `${finalizedCount} hasil ujian telah dikunci secara PERMANEN (Final) oleh ${reviewerName} (${reviewerRole.toUpperCase()}). Nilai kini otomatis masuk ke buku nilai & rapor pendidikan.`,
      'success'
    );
    await syncStateToServer(newState);
    return true;
  };

  const saveRaporPendidikanDoc = async (docData: RaporPendidikanDoc): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const existing = cur.raportPendidikanDocs || [];
    const filtered = existing.filter((d) => d.id !== docData.id && d.tahun !== docData.tahun);
    const updated = [docData, ...filtered];

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      raportPendidikanDocs: updated,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    showToast(
      'Rapor Pendidikan Disimpan',
      `Berhasil membaca dan menyimpan data RAPOR-PBD Kemendikdasmen Tahun ${docData.tahun}.`,
      'success'
    );
    await syncStateToServer(newState);
    return true;
  };

  const deleteRaporPendidikanDoc = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const updated = (cur.raportPendidikanDocs || []).filter((d) => d.id !== id);

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      raportPendidikanDocs: updated,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    showToast('Rapor Pendidikan Dihapus', 'File Rapor Pendidikan telah dihapus dari sistem.', 'info');
    await syncStateToServer(newState);
    return true;
  };

  const saveLitNumScheduleConfig = async (config: LitNumScheduleConfig): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      litnumScheduleConfig: {
        ...config,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser?.nama || 'Koordinator LitNum',
      },
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    showToast(
      config.isEnabled ? 'Penjadwalan LitNum DIAKTIFKAN' : 'Penjadwalan LitNum DINONAKTIFKAN',
      config.isEnabled
        ? `Siswa dapat mengerjakan Literasi & Numerasi pada jam ${config.jamMulai} - ${config.jamSelesai} WIB.`
        : 'Pengerjaan Literasi & Numerasi telah ditutup untuk siswa.',
      config.isEnabled ? 'success' : 'warning'
    );
    await syncStateToServer(newState);
    return true;
  };

  const saveDailyAttendance = async (attendance: import('../types').DailyClassAttendance): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    if (currentUser && !canEditDailyClassAttendance(currentUser, attendance.kelasId || attendance.kelas, cur.classes || [])) {
      showToast(
        'Akses Ditolak',
        `Akun Anda tidak memiliki penugasan Wali Kelas / Guru BK / Kesiswaan untuk kelas ${attendance.kelas}.`,
        'error'
      );
      return false;
    }

    const existing = cur.dailyAttendances || [];
    const index = existing.findIndex((a) => a.id === attendance.id);
    let updated: import('../types').DailyClassAttendance[];
    if (index >= 0) {
      updated = [...existing];
      updated[index] = attendance;
    } else {
      updated = [attendance, ...existing];
    }

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      dailyAttendances: updated,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    showToast(
      'Presensi Siswa Tersimpan',
      `Presensi kelas ${attendance.kelas} tanggal ${attendance.tanggal} berhasil disimpan & disinkronkan ke cloud.`,
      'success'
    );
    await syncStateToServer(newState, false, 'dailyAttendances');
    return true;
  };

  const deleteDailyAttendance = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const updated = (cur.dailyAttendances || []).filter((a) => a.id !== id);
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      dailyAttendances: updated,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    showToast('Presensi Dihapus', 'Data presensi harian rombel telah dihapus.', 'info');
    await syncStateToServer(newState);
    return true;
  };

  const saveDailyAttendanceBatch = async (attendances: import('../types').DailyClassAttendance[]): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !attendances || attendances.length === 0) return false;

    const existing = cur.dailyAttendances || [];
    const map = new Map<string, import('../types').DailyClassAttendance>();
    existing.forEach((a) => map.set(a.id, a));
    attendances.forEach((a) => map.set(a.id, a));

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      dailyAttendances: Array.from(map.values()),
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    showToast('Presensi Batch Disimpan', `Berhasil menyinkronkan ${attendances.length} lembar presensi ke cloud.`, 'success');
    await syncStateToServer(newState);
    return true;
  };

  const clearAllDailyAttendances = async (): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      dailyAttendances: [],
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    showToast(
      'Presensi Dikosongkan',
      'Seluruh data presensi siswa telah berhasil direset menjadi 0. Siap dihubungkan dengan Master Data.',
      'info'
    );
    await syncStateToServer(newState, true, 'dailyAttendances', { explicitAction: true });
    return true;
  };

  const saveJadwalMengajar = async (item: JadwalMengajarItem): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const existing = cur.jadwalMengajar || [];
    const idx = existing.findIndex((j) => j.id === item.id);
    const updatedItem = { ...item, updatedAt: new Date().toISOString() };
    const updated = idx >= 0
      ? existing.map((j, i) => (i === idx ? updatedItem : j))
      : [updatedItem, ...existing];

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      jadwalMengajar: updated,
    };
    showToast('Jadwal Tersimpan', `Jadwal ${item.mapelName} (${item.kelasName}) berhasil disimpan.`, 'success');
    await syncStateToServer(newState, false, 'jadwalMengajar');
    return true;
  };

  const saveJadwalMengajarBatch = async (items: JadwalMengajarItem[]): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !items || items.length === 0) return false;
    const map = new Map<string, JadwalMengajarItem>();
    (cur.jadwalMengajar || []).forEach((j) => map.set(j.id, j));
    const nowIso = new Date().toISOString();
    items.forEach((it) => map.set(it.id, { ...it, updatedAt: nowIso }));

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      jadwalMengajar: Array.from(map.values()),
    };
    showToast('Jadwal Mengajar Diperbarui', `${items.length} entri jadwal mengajar telah disimpan.`, 'success');
    await syncStateToServer(newState, false, 'jadwalMengajar');
    return true;
  };

  const deleteJadwalMengajar = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const updated = (cur.jadwalMengajar || []).filter((j) => j.id !== id);
    const deletedIds = Array.from(new Set([...(cur.deletedIds || []), id])).slice(-1000);
    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      jadwalMengajar: updated,
      deletedIds,
    };
    showToast('Jadwal Dihapus', 'Entri jadwal mengajar telah dihapus.', 'info');
    await syncStateToServer(newState);
    return true;
  };

  const saveJurnalWithAbsensiMapel = async (params: {
    jurnal: JurnalMengajarRecord;
    details: AbsensiMapelDetailRecord[];
    silent?: boolean;
  }): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    if (!params.jurnal.materiPokok || !params.jurnal.materiPokok.trim()) {
      showToast('Materi Pokok Wajib Diisi', 'Mohon isi Materi Pokok / Kompetensi Dasar sebelum menyimpan jurnal.', 'warning');
      return false;
    }

    if (
      currentUser &&
      !canEditSubjectJournal(
        currentUser,
        params.jurnal.mapelId || params.jurnal.mapelName,
        cur.subjects || [],
        cur.jadwalMengajar || []
      )
    ) {
      showToast('Akses Ditolak', `Anda tidak terdaftar sebagai pengampu mata pelajaran ${params.jurnal.mapelName}.`, 'error');
      return false;
    }

    const nowIso = new Date().toISOString();
    const jurnalToSave: JurnalMengajarRecord = {
      ...params.jurnal,
      materiPokok: params.jurnal.materiPokok.trim(),
      updatedAt: nowIso,
      createdAt: params.jurnal.createdAt || nowIso,
    };

    const existingJournals = cur.jurnalMengajar || [];
    const jIdx = existingJournals.findIndex((j) => j.id === jurnalToSave.id);
    const updatedJournals =
      jIdx >= 0
        ? existingJournals.map((j, i) => (i === jIdx ? jurnalToSave : j))
        : [jurnalToSave, ...existingJournals];

    // Atomic replacement of student detail rows belonging to this jurnalId
    const filteredDetails = (cur.absensiMapelDetails || []).filter(
      (d) => d.jurnalId !== jurnalToSave.id
    );
    const cleanDetails = params.details.map((d) => ({
      ...d,
      id: `${jurnalToSave.id}__${d.siswaId}`,
      jurnalId: jurnalToSave.id,
      updatedAt: nowIso,
    }));
    const updatedDetails = [...cleanDetails, ...filteredDetails];

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      jurnalMengajar: updatedJournals,
      absensiMapelDetails: updatedDetails,
    };

    if (!params.silent) {
      showToast(
        'Jurnal & Absensi Mapel Tersimpan',
        `${jurnalToSave.mapelName} (${jurnalToSave.kelasName} · Jam ${jurnalToSave.jamKe}) berhasil disimpan ke cloud.`,
        'success'
      );
    }
    await syncStateToServer(newState);
    return true;
  };

  const deleteJurnalMengajar = async (jurnalId: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;
    const deletedDetailIds = (cur.absensiMapelDetails || [])
      .filter((d) => d.jurnalId === jurnalId)
      .map((d) => d.id);
    const updatedJournals = (cur.jurnalMengajar || []).filter((j) => j.id !== jurnalId);
    const updatedDetails = (cur.absensiMapelDetails || []).filter((d) => d.jurnalId !== jurnalId);
    const deletedIds = Array.from(
      new Set([...(cur.deletedIds || []), jurnalId, ...deletedDetailIds])
    ).slice(-1000);

    const newState: AppState = {
      ...cur,
      version: (cur.version || 1) + 1,
      jurnalMengajar: updatedJournals,
      absensiMapelDetails: updatedDetails,
      deletedIds,
    };
    showToast('Jurnal Dihapus', 'Jurnal mengajar beserta rincian absensi sesi tersebut telah dihapus.', 'info');
    await syncStateToServer(newState);
    return true;
  };

  const saveGradeRecapSheet = async (
    sheet: import('../types').SubjectGradeRecapSheet,
    silent?: boolean
  ): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !sheet || !sheet.id) return false;

    const existingSheets = cur.gradeRecapSheets ? [...cur.gradeRecapSheets] : [];
    const idx = existingSheets.findIndex((s) => s.id === sheet.id);
    const nowMs = Date.now();
    const updatedSheet = {
      ...sheet,
      updatedAt: new Date(nowMs).toISOString(),
      updatedAtMs: Math.max(Number(sheet.updatedAtMs) || 0, nowMs),
      lastAutosavedAt: new Date(nowMs).toISOString(),
    };

    if (idx >= 0) {
      existingSheets[idx] = updatedSheet;
    } else {
      existingSheets.push(updatedSheet);
    }

    const newState: AppState = {
      ...cur,
      gradeRecapSheets: existingSheets,
      version: (cur.version || 1) + 1,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    if (!silent) {
      showToast('Rekap Nilai Disimpan', `Data rekap nilai ${sheet.mataPelajaran} kelas ${sheet.kelas} berhasil disimpan.`, 'success');
    }
    await syncStateToServer(newState);
    return true;
  };

  const upsertUnifiedExamGradesBatch = async (params: {
    assessmentId?: string;
    subjectName: string;
    examKind: Assessment['jenis'];
    metodeUjian: import('../types').ExamMethodType;
    entries: UnifiedGradeUpsertEntry[];
    updatedAssessmentFields?: Partial<Assessment>;
    silent?: boolean;
  }): Promise<boolean> => {
    try {
      const cur = stateRef.current;
      if (!cur || !params || !Array.isArray(params.entries) || params.entries.length === 0) return false;

      const { assessments, gradeRecapSheets, updatedCount } = buildUnifiedGradeUpsertState(cur, params);
      const interimState: AppState = {
        ...cur,
        assessments,
        gradeRecapSheets,
        version: (cur.version || 1) + 1,
        lastUpdated: new Date().toISOString(),
      };

      const newState = deduplicateAppState(interimState);
      stateRef.current = newState;
      setState(newState);
      persistLocalState(newState);
      syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

      if (!params.silent) {
        showToast(
          'Nilai & Leger Tersinkron',
          `${updatedCount} nilai siswa (${params.subjectName} - Mode ${params.metodeUjian}) berhasil di-upsert ke Data Nilai & Leger Kelas.`,
          'success'
        );
      }

      await syncStateToServer(newState);
      return true;
    } catch (error) {
      console.error('[AppContext] upsertUnifiedExamGradesBatch error:', error);
      return false;
    }
  };

  const lockGradeRecapSheetFinal = async (sheetId: string, note?: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !sheetId) return false;

    const existingSheets = cur.gradeRecapSheets ? [...cur.gradeRecapSheets] : [];
    const idx = existingSheets.findIndex((s) => s.id === sheetId);
    if (idx === -1) {
      showToast('Lembar Tidak Ditemukan', 'Gagal mengunci: Lembar nilai belum disimpan ke sistem.', 'error');
      return false;
    }

    const currentSheet = existingSheets[idx];
    const updatedSheet: import('../types').SubjectGradeRecapSheet = {
      ...currentSheet,
      isFinalLocked: true,
      statusLock: 'FINAL',
      finalizedAt: new Date().toISOString(),
      finalizedBy: currentUser?.nama || 'Guru Pengampu',
      finalizedByRole: currentUser?.role || 'guru',
      finalizedNote: note || 'Nilai resmi telah diverifikasi lengkap dan dikunci secara permanen.',
      updatedAt: new Date().toISOString(),
    };

    existingSheets[idx] = updatedSheet;

    const newState: AppState = {
      ...cur,
      gradeRecapSheets: existingSheets,
      version: (cur.version || 1) + 1,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    showToast(
      'Nilai Dikunci Permanen',
      `Seluruh nilai ${currentSheet.mataPelajaran} kelas ${currentSheet.kelas} resmi dikunci permanen (FINAL) dan tidak dapat dirubah kembali.`,
      'success'
    );
    await syncStateToServer(newState);
    return true;
  };

  const unlockGradeRecapSheetAdmin = async (sheetId: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !sheetId) return false;

    const isAdmin = currentUser?.role === 'admin' || currentUser?.role === 'operator';
    if (!isAdmin) {
      showToast('Akses Ditolak', 'Hanya Administrator yang memiliki wewenang membuka kunci lembar nilai permanen.', 'error');
      return false;
    }

    const existingSheets = cur.gradeRecapSheets ? [...cur.gradeRecapSheets] : [];
    const idx = existingSheets.findIndex((s) => s.id === sheetId);
    if (idx === -1) return false;

    const currentSheet = existingSheets[idx];
    const updatedSheet: import('../types').SubjectGradeRecapSheet = {
      ...currentSheet,
      isFinalLocked: false,
      statusLock: 'DRAFT',
      finalizedNote: `Kunci dibuka oleh Admin (${currentUser?.nama}) pada ${new Date().toLocaleString('id-ID')}`,
      updatedAt: new Date().toISOString(),
    };

    existingSheets[idx] = updatedSheet;

    const newState: AppState = {
      ...cur,
      gradeRecapSheets: existingSheets,
      version: (cur.version || 1) + 1,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    showToast('Kunci Dibuka (Admin Override)', `Lembar nilai ${currentSheet.mataPelajaran} ${currentSheet.kelas} kini berstatus DRAFT dan dapat diedit kembali.`, 'info');
    await syncStateToServer(newState);
    return true;
  };

  const saveHistoricalLegerRecord = async (
    record: import('../types').HistoricalLegerImportRecord
  ): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !record) return false;

    const existing = cur.historicalLegers ? [...cur.historicalLegers] : [];
    const idx = existing.findIndex((r) => r.id === record.id);
    if (idx >= 0) {
      existing[idx] = record;
    } else {
      existing.unshift(record);
    }

    const newState: AppState = {
      ...cur,
      historicalLegers: existing,
      version: (cur.version || 1) + 1,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    showToast(
      'Leger Historis Disimpan',
      `Berhasil menyimpan leger riwayat ${record.kelasAsal} (${record.tahunAjaranAsal}) dengan ${record.totalMatchedStudents} siswa terhubung.`,
      'success'
    );
    await syncStateToServer(newState);
    return true;
  };

  const deleteHistoricalLegerRecord = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const existing = (cur.historicalLegers || []).filter((r) => r.id !== id);
    const newState: AppState = {
      ...cur,
      historicalLegers: existing,
      version: (cur.version || 1) + 1,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    showToast('Leger Historis Dihapus', 'Data riwayat leger nilai telah dihapus.', 'info');
    await syncStateToServer(newState);
    return true;
  };

  const deleteGradeRecapSheet = async (id: string): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur) return false;

    const existingSheets = (cur.gradeRecapSheets || []).filter((s) => s.id !== id);
    const newState: AppState = {
      ...cur,
      gradeRecapSheets: existingSheets,
      version: (cur.version || 1) + 1,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    showToast('Rekap Nilai Dihapus', 'Lembar rekapitulasi nilai telah dihapus.', 'info');
    await syncStateToServer(newState, true, 'gradeRecapSheets', { explicitAction: true });
    return true;
  };

  const deleteMultipleGradeRecapSheets = async (ids: string[]): Promise<boolean> => {
    const cur = stateRef.current;
    if (!cur || !Array.isArray(ids) || ids.length === 0) return false;

    const idSet = new Set(ids);
    const existingSheets = (cur.gradeRecapSheets || []).filter((s) => !idSet.has(s.id));
    const removedCount = (cur.gradeRecapSheets || []).length - existingSheets.length;
    if (removedCount === 0) return false;

    const newState: AppState = {
      ...cur,
      gradeRecapSheets: existingSheets,
      version: (cur.version || 1) + 1,
    };

    stateRef.current = newState;
    setState(newState);
    persistLocalState(newState);
    syncChannelRef.current?.postMessage({ type: 'STATE_UPDATED' });

    showToast(
      'Data Nilai Dihapus Massal',
      `${removedCount} lembar rekapitulasi nilai telah dihapus oleh Administrator.`,
      'info'
    );
    await syncStateToServer(newState, true, 'gradeRecapSheets', { explicitAction: true });
    return true;
  };

  const restoreRollingSnapshot = async (snapshotId: string): Promise<boolean> => {
    try {
      const snap = await getRollingSnapshotById(snapshotId);
      if (!snap || !snap.state) {
        showToast('Snapshot Tidak Ditemukan', 'Cadangan lokal tidak tersedia atau sudah kadaluarsa.', 'error');
        return false;
      }
      const restored = normalizeStateSubjects(deduplicateAppState(migrateLegacyStateTimestamps({
        ...snap.state,
        version: Math.max((stateRef.current?.version || 1) + 1, (snap.state.version || 1) + 1),
        lastUpdated: new Date().toISOString(),
      })));
      stateRef.current = restored;
      setState(restored);
      persistLocalState(restored);
      await syncStateToServer(restored, true, 'all', { explicitAction: true });
      const snaps = await listRollingSnapshotsMeta();
      setRollingSnapshots(snaps);
      showToast('Pemulihan Snapshot Berhasil', `Data sistem dipulihkan ke cadangan lokal ${new Date(snap.createdAtMs).toLocaleString('id-ID')}.`, 'success');
      return true;
    } catch {
      showToast('Gagal Memulihkan Snapshot', 'Terjadi kesalahan saat memulihkan cadangan lokal.', 'error');
      return false;
    }
  };

  const computedSyncUiStatus: SyncUiStatus =
    isSyncing
      ? 'syncing'
      : !isOnline
      ? 'offline_local'
      : failedMutationCount > 0
      ? 'sync_error'
      : 'online_synced';

  return (
    <AppContext.Provider
      value={{
        state: state as AppState,
        currentUser,
        setCurrentUser,
        currentView,
        setCurrentView,
        selectedAssessmentId,
        setSelectedAssessmentId,
        loading,
        isSyncing,
        isOnline,
        lastSyncTime,
        cloudSyncStatus: isSyncing ? 'syncing' : (isOnline ? 'synced' : 'offline'),
        hydrationStatus,
        syncUiStatus: computedSyncUiStatus,
        pendingMutationCount,
        failedMutationCount,
        rollingSnapshots,
        restoreRollingSnapshot,
        forceCloudSync: async () => {
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            setIsOnline(false);
            showToast(
              'Mode Offline (Tersimpan Lokal)',
              `${pendingMutationCount} perubahan tetap aman di antrean lokal dan akan tersinkron otomatis saat koneksi internet kembali.`,
              'warning'
            );
            return;
          }
          try {
            setIsSyncing(true);
            await networkAdaptiveEngine.retryFailedMutations();
            await networkAdaptiveEngine.drainQueue();
            setPendingMutationCount(networkAdaptiveEngine.getPendingQueueCount());
            setFailedMutationCount(networkAdaptiveEngine.getFailedQueueCount());
            await refreshState(false, false, true);
            const snaps = await listRollingSnapshotsMeta();
            setRollingSnapshots(snaps);
            showToast(
              'Sinkronisasi Cloud Berhasil',
              'Seluruh antrean perubahan lokal dan data terbaru telah tersinkronisasi aman ke cloud server.',
              'success'
            );
          } catch (e) {
            showToast('Perlu Sinkronisasi Ulang', 'Antrean lokal tetap aman tersimpan di perangkat. Silakan coba sinkronkan kembali saat jaringan stabil.', 'warning');
          } finally {
            setIsSyncing(false);
          }
        },
        syncEngineMetrics,
        setSyncDataSaverPreference,
        toasts,
        showToast,
        removeToast,
        refreshState,
        updateSchoolInfo,
        saveTeacher,
        saveTeachersBatch,
        deleteTeacher,
        deleteTeachersBatch,
        saveAssessment,
        saveAssessmentsBatch,
        deleteAssessment,
        deleteAssessmentsBatch,
        deleteSubmission,
        saveStudent,
        saveStudentsBatch,
        deleteStudent,
        deleteStudentsBatch,
        saveClass,
        deleteClass,
        saveSubject,
        saveSubjectsBatch,
        replaceSubjectsAll,
        importSubjectsComplete,
        deleteSubject,
        deleteSubjectsBatch,
        saveFeedback,
        updateFeedbackStatus,
        deleteFeedback,
        clearAllFeedbacks,
        addNotification,
        markNotificationAsRead,
        markAllNotificationsAsRead,
        deleteNotification,
        clearAllNotifications,
        toggleFeedbackBestTestimonial,
        saveBeritaAcara,
        deleteBeritaAcara,
        deleteBeritaAcaraBatch,
        verifyBeritaAcaraKepsek,
        saveSupervisiCatatan,
        deleteSupervisiCatatan,
        saveCalendarEvent,
        deleteCalendarEvent,
        toggleCalendarEventComplete,
        saveCalendarEventsBatch,
        saveAnnouncement,
        deleteAnnouncement,
        toggleAnnouncementPin,
        toggleAnnouncementActive,
        saveAIStudioPrompt,
        deleteAIStudioPrompt,
        resetAIStudioPromptsToDefault,
        resetAllData,
        resetCorrectionData,
        cleanSystemGarbage,
        toggleTeacherOnlineStatus,
        setTeachersStatusBatch,
        exportBackupJSON,
        importBackupJSON,
        createManualArchive,
        deleteArchive,
        saveBKProfile,
        deleteBKProfile,
        saveBKEmotionLog,
        deleteBKEmotionLog,
        saveBKReferral,
        deleteBKReferral,
        saveBKCounselingLog,
        deleteBKCounselingLog,
        saveBKHabitLog,
        deleteBKHabitLog,
        resetAllBKData,
        updateExamTokenConfig,
        updateGradeExamToken,
        generateAllGradeTokens,
        generateStudentExamCredentials,
        resetSingleStudentExamCredential,
        lockStudentExamCredentials,
        unlockStudentExamCredentials,
        updateSingleStudentCredential,
        saveExamSchedule,
        deleteExamSchedule,
        saveTeacherExamAssignment,
        deleteTeacherExamAssignment,
        updateStudentExamSessionStatus,
        resetStudentLoginSession,
        setActiveExamSession,
        toggleDisabledExamType,
        toggleAllExamsDisabled,
        updateExamManagementState,
        saveLitNumRecordsBatch,
        deleteLitNumRecord,
        saveRaporPendidikanDoc,
        deleteRaporPendidikanDoc,
        saveLitNumScheduleConfig,
        saveDailyAttendance,
        deleteDailyAttendance,
        saveDailyAttendanceBatch,
        clearAllDailyAttendances,
        saveJadwalMengajar,
        saveJadwalMengajarBatch,
        deleteJadwalMengajar,
        saveJurnalWithAbsensiMapel,
        deleteJurnalMengajar,
        saveGradeRecapSheet,
        upsertUnifiedExamGradesBatch,
        deleteGradeRecapSheet,
        deleteMultipleGradeRecapSheets,
        lockGradeRecapSheetFinal,
        unlockGradeRecapSheetAdmin,
        saveHistoricalLegerRecord,
        deleteHistoricalLegerRecord,
        selectedModule,
        setSelectedModule,
        activeExamTab,
        setActiveExamTab,
        activeLitNumTab,
        setActiveLitNumTab,
        activeSupervisiTab,
        setActiveSupervisiTab,
        handleSaveDraftReview,
        handleFinalizeExamScores,
        networkProfile,
        setNetworkPreference,
        simulateTeacherSession,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
