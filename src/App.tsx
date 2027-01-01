import React, { useState, useEffect, Suspense, lazy } from 'react';
import { LanguageProvider } from './context/LanguageContext';
import { AppProvider, useApp } from './context/AppContext';
import { AutosaveProvider } from './context/AutosaveContext';
import { MobilePhotoBridgeProvider } from './context/MobilePhotoBridgeContext';
import { MobilePhotoBridgeChrome } from './components/MobilePhotoBridgeChrome';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { ToastContainer } from './components/Toast';
import { parseVerificationDataFromUrl, VerificationData } from './utils/authenticProofHelper';
import { canUserAccessSupervisorPortal, isUserAdminOrOperator, isExamSupervisorModeActive } from './types';
import { FooterDisclaimer } from './components/FooterDisclaimer';
import { GlobalLoadingIndicator } from './components/GlobalLoadingIndicator';
import { ChromePCAutoInstallPrompt } from './components/ChromePCAutoInstallPrompt';
import { ViewErrorBoundary } from './components/ViewErrorBoundary';

// Route & Component Code-Splitting (React.lazy) for Ultra-Fast Mobile FCP/TTI
const LoginAdminView = lazy(() => import('./components/LoginAdminView').then((m) => ({ default: m.LoginAdminView })));
const LoginGtkView = lazy(() => import('./components/LoginGtkView').then((m) => ({ default: m.LoginGtkView })));
const ProctorMonitorDashboard = lazy(() => import('./components/ProctorMonitorDashboard').then((m) => ({ default: m.ProctorMonitorDashboard })));
const DashboardOverview = lazy(() => import('./components/DashboardOverview').then((m) => ({ default: m.DashboardOverview })));
const MassGradingView = lazy(() => import('./components/MassGradingView').then((m) => ({ default: m.MassGradingView })));
const LjkAsasScannerStudio = lazy(() => import('./components/LjkAsasScannerStudio').then((m) => ({ default: m.LjkAsasScannerStudio })));
const AssessmentBankView = lazy(() => import('./components/AssessmentBankView').then((m) => ({ default: m.AssessmentBankView })));
const ItemAnalysisView = lazy(() => import('./components/ItemAnalysisView').then((m) => ({ default: m.ItemAnalysisView })));
const RaportSTSView = lazy(() => import('./components/RaportSTSView').then((m) => ({ default: m.RaportSTSView })));
const StudentGradesRosterView = lazy(() => import('./components/StudentGradesRosterView').then((m) => ({ default: m.StudentGradesRosterView })));
const RekapNilaiLegerModule = lazy(() => import('./components/RekapNilaiLegerModule').then((m) => ({ default: m.RekapNilaiLegerModule })));
const RekapNilaiDashboardView = lazy(() => import('./components/RekapNilaiDashboardView').then((m) => ({ default: m.RekapNilaiDashboardView })));
const MasterStudentsView = lazy(() => import('./components/MasterStudentsView').then((m) => ({ default: m.MasterStudentsView })));
const MasterTeachersView = lazy(() => import('./components/MasterTeachersView').then((m) => ({ default: m.MasterTeachersView })));
const MasterClassSubjectView = lazy(() => import('./components/MasterClassSubjectView').then((m) => ({ default: m.MasterClassSubjectView })));
const TeacherFeedbackView = lazy(() => import('./components/TeacherFeedbackView').then((m) => ({ default: m.TeacherFeedbackView })));
const AdminFeedbackManagementView = lazy(() => import('./components/AdminFeedbackManagementView').then((m) => ({ default: m.AdminFeedbackManagementView })));
const AdminAnnouncementManagementView = lazy(() => import('./components/AdminAnnouncementManagementView').then((m) => ({ default: m.AdminAnnouncementManagementView })));
const AdminDeveloperHub = lazy(() => import('./components/AdminDeveloperHub').then((m) => ({ default: m.AdminDeveloperHub })));
const AdminSecurityCenterView = lazy(() => import('./components/AdminSecurityCenterView').then((m) => ({ default: m.AdminSecurityCenterView })));
const BeritaAcaraView = lazy(() => import('./components/BeritaAcaraView').then((m) => ({ default: m.BeritaAcaraView })));
const ArchivesView = lazy(() => import('./components/ArchivesView').then((m) => ({ default: m.ArchivesView })));
const AcademicCalendarView = lazy(() => import('./components/AcademicCalendarView').then((m) => ({ default: m.AcademicCalendarView })));
const ScheduleModuleView = lazy(() => import('./components/ScheduleManagement/ScheduleModuleView').then((m) => ({ default: m.ScheduleModuleView })));
const KepalaSekolahSupervisionView = lazy(() => import('./components/KepalaSekolahSupervisionView').then((m) => ({ default: m.KepalaSekolahSupervisionView })));
const PortalSelectionView = lazy(() => import('./components/PortalSelectionView').then((m) => ({ default: m.PortalSelectionView })));
const RoleGatewayView = lazy(() => import('./components/RoleGatewayView').then((m) => ({ default: m.RoleGatewayView })));
const StudentPortalView = lazy(() => import('./components/StudentPortalView').then((m) => ({ default: m.StudentPortalView })));
const BimbinganKonselingView = lazy(() => import('./components/BimbinganKonselingView').then((m) => ({ default: m.BimbinganKonselingView })));
const LitNumManagementView = lazy(() => import('./components/LitNumManagementView').then((m) => ({ default: m.LitNumManagementView })));
const ExamManagementDashboardView = lazy(() => import('./components/ExamManagementDashboardView').then((m) => ({ default: m.ExamManagementDashboardView })));
const ExamTokenView = lazy(() => import('./components/ExamTokenView').then((m) => ({ default: m.ExamTokenView })));
const ExamCredentialsView = lazy(() => import('./components/ExamCredentialsView').then((m) => ({ default: m.ExamCredentialsView })));
const ExamCardsView = lazy(() => import('./components/ExamCardsView').then((m) => ({ default: m.ExamCardsView })));
const ExamSchedulesView = lazy(() => import('./components/ExamSchedulesView').then((m) => ({ default: m.ExamSchedulesView })));
const ExamAssignmentsView = lazy(() => import('./components/ExamAssignmentsView').then((m) => ({ default: m.ExamAssignmentsView })));
const ExamAttendanceView = lazy(() => import('./components/ExamAttendanceView').then((m) => ({ default: m.ExamAttendanceView })));
const ExamSecurityManager = lazy(() => import('./components/ExamSecurityManager').then((m) => ({ default: m.ExamSecurityManager })));
const AdminExamSecurityPolicyView = lazy(() => import('./components/AdminExamSecurityPolicyView').then((m) => ({ default: m.AdminExamSecurityPolicyView })));
const OperatorSessionControlView = lazy(() => import('./components/OperatorSessionControlView').then((m) => ({ default: m.OperatorSessionControlView })));
const ProctorLiveCommandCenter = lazy(() => import('./components/ProctorLiveCommandCenter').then((m) => ({ default: m.ProctorLiveCommandCenter })));
const ExamMultiClassRoomsView = lazy(() => import('./components/ExamMultiClassRoomsView').then((m) => ({ default: m.ExamMultiClassRoomsView })));
const ExamProctorScheduleView = lazy(() => import('./components/ExamProctorScheduleView').then((m) => ({ default: m.ExamProctorScheduleView })));
const MobileProctorMonitorView = lazy(() => import('./components/MobileProctorMonitorView').then((m) => ({ default: m.MobileProctorMonitorView })));
const TugasHarianView = lazy(() => import('./components/TugasHarianView').then((m) => ({ default: m.TugasHarianView })));
const StudentAttendanceView = lazy(() => import('./components/StudentAttendanceView').then((m) => ({ default: m.StudentAttendanceView })));
const SchoolSettingsModal = lazy(() => import('./components/SchoolSettingsModal').then((m) => ({ default: m.SchoolSettingsModal })));
const DeepLearningGuideModal = lazy(() => import('./components/DeepLearningGuideModal').then((m) => ({ default: m.DeepLearningGuideModal })));
const TemplateGuideModal = lazy(() => import('./components/TemplateGuideModal').then((m) => ({ default: m.TemplateGuideModal })));
const ProfileEditModal = lazy(() => import('./components/ProfileEditModal').then((m) => ({ default: m.ProfileEditModal })));
const LogoutConfirmModal = lazy(() => import('./components/LogoutConfirmModal').then((m) => ({ default: m.LogoutConfirmModal })));
const ChangeModuleConfirmModal = lazy(() => import('./components/ChangeModuleConfirmModal').then((m) => ({ default: m.ChangeModuleConfirmModal })));
const ResetConfirmModal = lazy(() => import('./components/ResetConfirmModal').then((m) => ({ default: m.ResetConfirmModal })));
const DigitalVerificationModal = lazy(() => import('./components/DigitalVerificationModal').then((m) => ({ default: m.DigitalVerificationModal })));
const StandaloneSupervisorPortal = lazy(() => import('./components/StandaloneSupervisorPortal').then((m) => ({ default: m.StandaloneSupervisorPortal })));
const MobileUploadView = lazy(() => import('./components/MobileUploadView').then((m) => ({ default: m.MobileUploadView })));
const MaintenanceScreen = lazy(() => import('./components/MaintenanceScreen').then((m) => ({ default: m.MaintenanceScreen })));
import {
  Loader2,
  PanelLeftOpen,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ProtectedRoute } from './components/ProtectedRoute';

import {
  getPathnameFromView,
  getPathnameFromModule,
  isPortalPath,
  resolveRouteFromUrl,
  canAccessKesiswaanPath,
  getCanonicalAttendanceView,
  markStaffLoggedOutForPortalLanding,
} from './utils/urlRouter';
import { getUserAttendanceCapabilities } from './utils/attendanceAccessHelper';
import { safeRemoveItem } from './utils/safeStorage';
import { scrollToTop, useAutoScrollToTop } from './utils/scrollHelper';
import { applyDocumentSeoMetadata } from './utils/seoMetadata';

const RouteChunkFallback: React.FC = () => (
  <div className="min-h-[45vh] flex flex-col items-center justify-center p-6 text-slate-600 gap-3">
    <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
    <p className="text-xs font-bold tracking-wide uppercase text-slate-500">Memuat Modul...</p>
  </div>
);

const MainAppLayout: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    state,
    currentUser,
    setCurrentUser,
    currentView,
    setCurrentView,
    loading,
    showToast,
    selectedModule,
    setSelectedModule,
    activeExamTab,
    setActiveExamTab,
    clearAllFeedbacks,
  } = useApp();

  // Periodic & automatic smooth scroll-to-top whenever routes, modules, or views change across the system
  useAutoScrollToTop([location.pathname, currentView, selectedModule], { smooth: true });

  // =========================================================================
  // ACCESS GUARD: PROTEKSI AKSES FITUR PENGAWAS UJIAN (CBT UMUM)
  // Otomatis menutup sesi & mengarahkan keluar bagi seluruh akun (Guru Mapel,
  // Admin, maupun Operator) jika Mode Ujian = NONAKTIF atau izin pengawas dicabut.
  // =========================================================================
  useEffect(() => {
    if (!currentUser) return;

    const proctorViews = [
      'exam-proctor-mobile',
      'proctor-monitor',
      'exam-proctor-monitor',
      'cbt-proctor-live',
      'standalone-supervisor',
    ];
    const isProctorViewActive = proctorViews.includes(currentView);
    const isProctorRouteActive =
      location.pathname.startsWith('/manajemen-ujian/proctor') ||
      location.pathname.startsWith('/manajemen-ujian/monitor-mobile') ||
      location.pathname === '/pengawas-cbt' ||
      location.pathname === '/proctor' ||
      location.pathname === '/portal-pengawas' ||
      location.pathname === '/monitor-pengawas' ||
      location.pathname === '/pengawas' ||
      location.pathname.startsWith('/pengawas/');

    if (isProctorViewActive || isProctorRouteActive || selectedModule === 'pengawas') {
      try {
        const liveTeacher = state?.teachers?.find((t) => t.id === currentUser.id) || currentUser;
        const isModeActive = isExamSupervisorModeActive(state?.schoolInfo);
        const canAccess = isModeActive && canUserAccessSupervisorPortal(liveTeacher, state?.schoolInfo);

        if (!canAccess) {
          if (isUserAdminOrOperator(liveTeacher) && selectedModule === 'manajemen-ujian') {
            setCurrentView('exam-management');
            navigate('/manajemen-ujian', { replace: true });
          } else {
            setSelectedModule('portal');
            setCurrentView('dashboard');
            navigate('/portal', { replace: true });
          }
          showToast(
            'Akses Pengawas Terkunci',
            'Mode Ujian / Pengawas CBT saat ini nonaktif. Hubungi Admin atau Operator untuk mengaktifkan Mode Ujian.',
            'warning'
          );
        }
      } catch {
        setSelectedModule('portal');
        setCurrentView('dashboard');
        navigate('/portal', { replace: true });
      }
    }
  }, [
    state?.schoolInfo?.globalProctorMode,
    state?.schoolInfo?.cbtSupervisorConfig,
    state?.teachers,
    currentUser,
    currentView,
    selectedModule,
    location.pathname,
    navigate,
    setCurrentView,
    setSelectedModule,
    showToast,
  ]);


  const searchParams = new URLSearchParams(window.location.search);
  const modeParam = searchParams.get('mode');
  const isMobileUpload = modeParam === 'mobile-upload' || modeParam === 'scanner';

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [sidebarHidden, setSidebarHidden] = useState(() => {
    return localStorage.getItem('smantri_sidebar_hidden') === 'true';
  });
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isDeepLearningOpen, setIsDeepLearningOpen] = useState(false);
  const [isTemplateGuideOpen, setIsTemplateGuideOpen] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [isLogoutModalOpen, setIsLogoutModalOpen] = useState(false);
  const [isChangeModuleModalOpen, setIsChangeModuleModalOpen] = useState(false);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [digitalVerificationData, setDigitalVerificationData] = useState<VerificationData | null>(() => {
    return parseVerificationDataFromUrl();
  });

  const toggleSidebarHidden = () => {
    setSidebarHidden((prev) => {
      const next = !prev;
      localStorage.setItem('smantri_sidebar_hidden', String(next));
      return next;
    });
  };

  // Restore user session if available in state for this specific tab
  useEffect(() => {
    if (state && !currentUser) {
      const savedUserId = sessionStorage.getItem('smantri_user_id') || localStorage.getItem('smantri_user_id');
      if (savedUserId) {
        const found = state.teachers.find((t) => t.id === savedUserId);
        if (found) {
          setCurrentUser(found);
        }
      }
    }
  }, [state, currentUser, setCurrentUser]);

  // Real-time localStorage event listener to detect storage changes from other browser tabs
  // Synchronizes user status (login/logout/switch user) and active module across tabs without page refresh
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      // 1. Synchronize user authentication status across browser tabs
      if (e.key === 'smantri_user_id' || e.key === 'smantri_user_profile') {
        const storedUserId = localStorage.getItem('smantri_user_id');
        if (storedUserId) {
          // If another tab logged in or switched to a different user
          if (!currentUser || currentUser.id !== storedUserId) {
            let userToSet: any = null;
            const profileStr = localStorage.getItem('smantri_user_profile');
            if (profileStr) {
              try {
                userToSet = JSON.parse(profileStr);
              } catch (err) {}
            }
            if (!userToSet && state?.teachers) {
              userToSet = state.teachers.find((t) => t.id === storedUserId) || null;
            }
            if (userToSet) {
              sessionStorage.setItem('smantri_user_id', userToSet.id);
              sessionStorage.setItem('smantri_user_profile', JSON.stringify(userToSet));
              setCurrentUser(userToSet);
            }
          }
        } else {
          // If another tab logged out (smantri_user_id was removed from localStorage)
          if (currentUser) {
            markStaffLoggedOutForPortalLanding();
            sessionStorage.removeItem('smantri_user_id');
            sessionStorage.removeItem('smantri_user_profile');
            sessionStorage.removeItem('smantri_intended_path');
            setCurrentUser(null);
            setSelectedModule('portal');
            setCurrentView('dashboard');
            safeRemoveItem('smantri_selected_module');
            safeRemoveItem('smantri_last_view');
            const curPath = window.location.pathname.replace(/\/$/, '') || '/';
            if (curPath !== '/welcome' && curPath !== '/login' && curPath !== '/login-admin' && curPath !== '/login-gtk') {
              navigate('/welcome', { replace: true, state: null });
            }
          }
        }
      }

      // 2. Synchronize active module across browser tabs in real-time
      if (e.key === 'smantri_selected_module') {
        const newModule = e.newValue || localStorage.getItem('smantri_selected_module');
        if (newModule && newModule !== selectedModule) {
          setSelectedModule(newModule as any);
        }
      }

      // 3. Synchronize active view across browser tabs in real-time
      if (e.key === 'smantri_last_view') {
        const newView = e.newValue || localStorage.getItem('smantri_last_view');
        if (newView && newView !== currentView) {
          setCurrentView(newView);
        }
      }

      // 4. Synchronize sidebar hidden state across tabs
      if (e.key === 'smantri_sidebar_hidden') {
        const isHidden = (e.newValue ?? localStorage.getItem('smantri_sidebar_hidden')) === 'true';
        setSidebarHidden(isHidden);
      }
    };

    window.addEventListener('storage', handleStorageChange);
    return () => {
      window.removeEventListener('storage', handleStorageChange);
    };
  }, [currentUser, state?.teachers, setCurrentUser, selectedModule, setSelectedModule, currentView, setCurrentView]);

  // Refs to track navigation sources and prevent circular reverse-sync / view revert glitch
  const isNavigatingFromStateRef = React.useRef(false);
  const lastTargetUrlRef = React.useRef<string>('');
  const lastProcessedUrlRef = React.useRef<string>('');

  const getCanonicalUrl = (module: string, view: string): string => {
    const liveUser = state?.teachers?.find((t) => t.id === currentUser?.id) || currentUser;
    if (module === 'portal') return '/portal';
    if (module === 'supervisi' || view.startsWith('supervisi-')) return getPathnameFromModule('supervisi', view);
    if (module === 'tugas') return '/tugas-harian';
    if (module === 'manajemen-data') return getPathnameFromModule('manajemen-data', view);
    if (module === 'bk-hebat') return getPathnameFromModule('bk-hebat', view);
    if (module === 'manajemen-ujian') return getPathnameFromModule('manajemen-ujian', view);
    if (module === 'litnum') return '/manajemen-literasi-numerasi';
    if (module === 'kesiswaan') {
      return getPathnameFromModule('kesiswaan', view, liveUser);
    }
    if (module === 'rekap-nilai') return getPathnameFromModule('rekap-nilai', view);
    if (module === 'sumatif') return getPathnameFromView(view);
    return getPathnameFromView(view);
  };

  // Synchronize active module and view based on URL pathname (Deep Linking & History)
  useEffect(() => {
    if (isMobileUpload) return;
    const curPath = location.pathname.replace(/\/$/, '') || '/';

    // If this URL change is the result of our internal state navigation, skip reverse-sync
    if (isNavigatingFromStateRef.current && curPath === lastTargetUrlRef.current) {
      isNavigatingFromStateRef.current = false;
      lastProcessedUrlRef.current = curPath;
      return;
    }
    isNavigatingFromStateRef.current = false;

    if (curPath === lastProcessedUrlRef.current) {
      return;
    }
    lastProcessedUrlRef.current = curPath;

    const routeInfo = resolveRouteFromUrl(curPath);

    if (routeInfo.isPortalRoute) {
      if (selectedModule !== 'portal') {
        setSelectedModule('portal');
      }
      return;
    }

    if (selectedModule !== routeInfo.module) {
      setSelectedModule(routeInfo.module);
    }
    if (currentView !== routeInfo.view) {
      setCurrentView(routeInfo.view);
    }
  }, [location.pathname, isMobileUpload, selectedModule, setSelectedModule, currentView, setCurrentView]);

  // Keep browser URL address bar in sync with current active module and view
  useEffect(() => {
    if (isMobileUpload) return;

    if (currentUser) {
      const targetPath = getCanonicalUrl(selectedModule, currentView);

      if (targetPath && location.pathname !== targetPath && !isPortalPath(location.pathname)) {
        lastTargetUrlRef.current = targetPath;
        isNavigatingFromStateRef.current = true;
        navigate(targetPath, { replace: true });
      }
    }
  }, [currentUser, selectedModule, currentView, isMobileUpload, location.pathname, navigate]);

  // Protect Role-Restricted Views & Auto Direct
  useEffect(() => {
    if (!currentUser) return;

    if (selectedModule === 'portal') {
      return;
    }

    const liveUser = state?.teachers?.find((t) => t.id === currentUser.id) || currentUser;
    const attendanceCaps = getUserAttendanceCapabilities(liveUser, state?.classes || [], state?.subjects || []);
    const isSubjectAttendanceView =
      currentView === 'absensi-mapel' ||
      currentView === 'jurnal-mengajar' ||
      currentView === 'absensi-mapel-riwayat' ||
      currentView === 'absensi-mapel-rekap';
    const isDailyAttendanceView =
      currentView === 'presensi-siswa' ||
      currentView === 'kesiswaan-input' ||
      currentView === 'kesiswaan-rekap' ||
      currentView === 'kesiswaan-rawan';
    const isAnyAttendanceView =
      isSubjectAttendanceView ||
      isDailyAttendanceView ||
      currentView === 'kesiswaan' ||
      currentView === 'kesiswaan-dashboard' ||
      currentView === 'kesiswaan-ringkasan';

    const examViews = [
      'exam-token',
      'exam-credentials',
      'exam-cards',
      'exam-schedules',
      'exam-assignments',
      'exam-attendance',
      'exam-management',
      'exam-rooms',
      'exam-proctor-schedules',
      'exam-proctor-mobile',
      'exam-security',
      'cbt-admin-policy',
      'cbt-operator-session',
      'cbt-proctor-live',
      'proctor-monitor',
      'exam-proctor-monitor',
    ];
    const rekapNilaiViews = [
      'rekap-nilai-dashboard',
      'rekap-nilai-leger',
      'rekap-nilai-cp',
      'rekap-nilai-erapor',
      'rekap-nilai-olahranking',
      'rekap-nilai-cetak',
    ];
    const sumatifExclusiveViews = [
      'assessments',
      'mass-grading',
      'ljk-asas-scanner',
      'item-analysis',
      'raport-sts',
      'student-grades',
    ];
    const manageViews = [
      'students',
      'teachers',
      'classes-subjects',
      'academic-calendar',
      'jadwal-pelajaran',
      'archives',
      'feedback-center',
      'ai-studio-hub',
      'security-center',
      'announcements',
    ];
    const feedbackViews = ['feedback', 'feedback-riwayat'];

    // Keep Exam sub-tab state synchronized whenever currentView points to a specific exam tab
    const examTabByView: Record<string, 'token' | 'credentials' | 'assignments' | 'schedules' | 'cards'> = {
      'exam-token': 'token',
      'exam-credentials': 'credentials',
      'exam-cards': 'cards',
      'exam-schedules': 'schedules',
      'exam-assignments': 'assignments',
    };
    const desiredExamTab = examTabByView[currentView];
    if (desiredExamTab && activeExamTab !== desiredExamTab) {
      setActiveExamTab(desiredExamTab);
    }

    if (liveUser.role === 'kepala_sekolah' || liveUser.isKepalaSekolah) {
      if (currentView.startsWith('supervisi-') && selectedModule !== 'supervisi') {
        setSelectedModule('supervisi');
      } else if (rekapNilaiViews.includes(currentView) && selectedModule !== 'rekap-nilai') {
        setSelectedModule('rekap-nilai');
      } else if (sumatifExclusiveViews.includes(currentView) && selectedModule !== 'sumatif') {
        setSelectedModule('sumatif');
      } else if (examViews.includes(currentView) && selectedModule !== 'manajemen-ujian') {
        setSelectedModule('manajemen-ujian');
      } else if ((currentView === 'bimbingan-konseling' || currentView.startsWith('bk-')) && selectedModule !== 'bk-hebat') {
        setSelectedModule('bk-hebat');
      } else if (currentView === 'litnum-management' && selectedModule !== 'litnum') {
        setSelectedModule('litnum');
      } else if (feedbackViews.includes(currentView) && selectedModule !== 'masukan-saran') {
        setSelectedModule('masukan-saran');
      } else if (isAnyAttendanceView && selectedModule !== 'kesiswaan') {
        setSelectedModule('kesiswaan');
      } else if (selectedModule !== 'supervisi' && selectedModule !== 'rekap-nilai' && selectedModule !== 'sumatif' && selectedModule !== 'manajemen-data' && selectedModule !== 'bk-hebat' && selectedModule !== 'manajemen-ujian' && selectedModule !== 'litnum' && selectedModule !== 'kesiswaan' && selectedModule !== 'masukan-saran') {
        setSelectedModule('supervisi');
      }
      const allowedForKepsek = [
        'supervisi-dashboard',
        'supervisi-presensi',
        'supervisi-berita-acara',
        'supervisi-guru',
        'supervisi-asesmen',
        'supervisi-nilai',
        'supervisi-bukti',
        'supervisi-rapor',
        'supervisi-bk',
        'supervisi-catatan',
        'supervisi-kepsek',
        'dashboard',
        'teachers',
        'feedback',
        'feedback-riwayat',
        'feedback-center',
        'archives',
        'academic-calendar',
        'jadwal-pelajaran',
        'bimbingan-konseling',
        'bk-konseling',
        'bk-kerawanan',
        'bk-karir',
        'bk-emosi',
        'bk-rujukan',
        'bk-kebiasaan',
        'bk-akuntabilitas',
        'assessments',
        'mass-grading',
        'ljk-asas-scanner',
        'student-grades',
        'item-analysis',
        'berita-acara',
        'raport-sts',
        'rekap-nilai-dashboard',
        'rekap-nilai-leger',
        'rekap-nilai-cp',
        'rekap-nilai-erapor',
        'rekap-nilai-olahranking',
        'rekap-nilai-cetak',
        'announcements',
        'students',
        'exam-management',
        'exam-rooms',
        'exam-proctor-schedules',
        'exam-proctor-mobile',
        'exam-token',
        'exam-credentials',
        'exam-cards',
        'exam-schedules',
        'exam-assignments',
        'exam-attendance',
        'litnum-management',
        'kesiswaan',
        'kesiswaan-dashboard',
        'kesiswaan-ringkasan',
        'kesiswaan-input',
        'kesiswaan-rekap',
        'kesiswaan-rawan',
        'presensi-siswa',
        'absensi-mapel',
        'jurnal-mengajar',
        'absensi-mapel-riwayat',
        'absensi-mapel-rekap',
      ];
      if (!allowedForKepsek.includes(currentView)) {
        setCurrentView('supervisi-dashboard');
      } else if (selectedModule === 'kesiswaan' && (currentView === 'presensi-siswa' || currentView === 'kesiswaan-dashboard')) {
        setCurrentView('kesiswaan');
      }
    } else if (liveUser.role === 'admin' || liveUser.role === 'operator' || liveUser.isAdmin || liveUser.isOperator) {
      const isStrictAdmin = Boolean(liveUser.role === 'admin' || liveUser.isAdmin || liveUser.roles?.includes('admin'));
      if (feedbackViews.includes(currentView) && selectedModule !== 'masukan-saran') {
        setSelectedModule('masukan-saran');
      } else if (selectedModule === 'masukan-saran' && currentView === 'dashboard') {
        setCurrentView(isStrictAdmin ? 'feedback-center' : 'feedback');
      } else if (manageViews.includes(currentView) && selectedModule !== 'manajemen-data' && selectedModule !== 'kesiswaan' && selectedModule !== 'bk-hebat' && selectedModule !== 'litnum' && !(currentView === 'feedback-center' && selectedModule === 'masukan-saran')) {
        setSelectedModule('manajemen-data');
      } else if (rekapNilaiViews.includes(currentView) && selectedModule !== 'rekap-nilai') {
        setSelectedModule('rekap-nilai');
      } else if (sumatifExclusiveViews.includes(currentView) && selectedModule !== 'sumatif') {
        setSelectedModule('sumatif');
      } else if (examViews.includes(currentView) && selectedModule !== 'manajemen-ujian') {
        setSelectedModule('manajemen-ujian');
      } else if ((currentView === 'bimbingan-konseling' || currentView.startsWith('bk-')) && selectedModule !== 'bk-hebat') {
        setSelectedModule('bk-hebat');
      } else if (currentView === 'litnum-management' && selectedModule !== 'litnum') {
        setSelectedModule('litnum');
      } else if (currentView === 'tugas' && selectedModule !== 'tugas') {
        setSelectedModule('tugas');
      } else if (currentView.startsWith('supervisi-') && selectedModule !== 'supervisi') {
        setSelectedModule('supervisi');
      } else if (isAnyAttendanceView && selectedModule !== 'kesiswaan') {
        setSelectedModule('kesiswaan');
        if (currentView === 'presensi-siswa' || currentView === 'kesiswaan-dashboard') {
          setCurrentView('kesiswaan');
        }
      } else if (selectedModule === 'kesiswaan' && (currentView === 'presensi-siswa' || currentView === 'kesiswaan-dashboard' || currentView === 'dashboard')) {
        setCurrentView('kesiswaan');
      }
    } else if (
      liveUser.role === 'guru' ||
      (liveUser.role as string) === 'guru_mapel' ||
      (liveUser.role as string) === 'guru_bk' ||
      (liveUser.role as string) === 'bk' ||
      (liveUser.role as string) === 'wali_kelas' ||
      (liveUser.role as string) === 'kesiswaan'
    ) {
      const isGuruBK = attendanceCaps.isGuruBK;
      const isGuruMapel = attendanceCaps.isGuruMapel;
      const hasKesiswaanAccess = canAccessKesiswaanPath(liveUser);

      const resolveAllowedAttendanceView = (desired: string): string => {
        if (desired === 'absensi-mapel' || desired === 'jurnal-mengajar' || desired === 'absensi-mapel-riwayat' || desired === 'absensi-mapel-rekap') {
          return attendanceCaps.canAccessSubjectJournal ? desired : getCanonicalAttendanceView(liveUser);
        }
        if (desired === 'kesiswaan-input' || desired === 'kesiswaan-rekap' || desired === 'kesiswaan-rawan' || desired === 'presensi-siswa') {
          if (attendanceCaps.canAccessDailyAttendance) {
            return desired === 'presensi-siswa' ? 'kesiswaan-input' : desired;
          }
          return 'absensi-mapel';
        }
        if (hasKesiswaanAccess) {
          return 'kesiswaan';
        }
        return getCanonicalAttendanceView(liveUser);
      };

      if (rekapNilaiViews.includes(currentView) && selectedModule !== 'rekap-nilai') {
        setSelectedModule('rekap-nilai');
      } else if (sumatifExclusiveViews.includes(currentView) && selectedModule !== 'sumatif') {
        setSelectedModule('sumatif');
      } else if (examViews.includes(currentView) && selectedModule !== 'manajemen-ujian') {
        setSelectedModule('manajemen-ujian');
      } else if (currentView === 'litnum-management' && selectedModule !== 'litnum') {
        setSelectedModule('litnum');
      } else if (currentView === 'tugas' && selectedModule !== 'tugas') {
        setSelectedModule('tugas');
      } else if (feedbackViews.includes(currentView) && selectedModule !== 'masukan-saran') {
        setSelectedModule('masukan-saran');
      } else if ((currentView === 'bimbingan-konseling' || currentView.startsWith('bk-')) && selectedModule !== 'bk-hebat') {
        setSelectedModule('bk-hebat');
      } else if (isAnyAttendanceView && selectedModule !== 'kesiswaan') {
        setSelectedModule('kesiswaan');
        const targetView = resolveAllowedAttendanceView(currentView);
        if (currentView !== targetView) {
          setCurrentView(targetView);
        }
      } else if (selectedModule === 'kesiswaan') {
        const targetView = resolveAllowedAttendanceView(currentView);
        if (currentView !== targetView) {
          setCurrentView(targetView);
        }
      } else if (isGuruBK && !isGuruMapel) {
        // Guru BK murni: hilangkan akses ke menu ujian mapel tetapi tetap dapat mengakses Dashboard & Absensi BK
        const restrictedForGuruBK = [
          'assessments',
          'mass-grading',
          'ljk-asas-scanner',
          'item-analysis',
          'berita-acara',
          'raport-sts',
          'student-grades',
          'classes-subjects',
          'teachers',
          'feedback-center',
          'supervisi-kepsek',
        ];
        if (restrictedForGuruBK.includes(currentView)) {
          setCurrentView('dashboard');
        }
      } else {
        const restrictedForGuru = ['classes-subjects', 'teachers', 'feedback-center', 'supervisi-kepsek'];
        if (restrictedForGuru.includes(currentView)) {
          setCurrentView('dashboard');
        }
      }
    }
  }, [currentUser, state?.teachers, state?.classes, state?.subjects, currentView, setCurrentView, selectedModule, setSelectedModule, activeExamTab, setActiveExamTab]);

  const handleLogoutConfirm = () => {
    markStaffLoggedOutForPortalLanding();
    setCurrentUser(null);
    safeRemoveItem('smantri_user_id');
    safeRemoveItem('smantri_user_profile');
    safeRemoveItem('smantri_session_expires');
    safeRemoveItem('smantri_selected_module');
    safeRemoveItem('smantri_last_view');
    sessionStorage.removeItem('smantri_user_id');
    sessionStorage.removeItem('smantri_user_profile');
    sessionStorage.removeItem('smantri_intended_path');
    setSelectedModule('portal');
    setCurrentView('dashboard');
    safeRemoveItem('smantri_selected_module');
    safeRemoveItem('smantri_last_view');
    setIsLogoutModalOpen(false);
    navigate('/welcome', { replace: true, state: null });
    scrollToTop({ smooth: true });
    showToast('Sampai Jumpa!', 'Anda telah keluar dari akun SiMantri (Sistem Informasi Akademik SMAN 3 Tumijajar).', 'info');
  };

  const handleChangeModuleConfirm = () => {
    setSelectedModule('portal');
    setIsChangeModuleModalOpen(false);
    navigate('/portal', { replace: true });
    scrollToTop({ smooth: true });
    showToast('Portal Modul', 'Anda telah kembali ke Portal Pilihan Modul.', 'info');
  };

  if (isMobileUpload) {
    return <MobileUploadView />;
  }

  if (loading && !state) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-sky-50/70 to-indigo-50/70 flex flex-col items-center justify-center text-slate-800 space-y-3">
        <Loader2 className="w-10 h-10 animate-spin text-indigo-600" />
        <p className="text-sm font-bold tracking-wide text-slate-700">Memuat Sistem SiMantri (Sistem Informasi Akademik SMAN 3 Tumijajar)...</p>
      </div>
    );
  }

  // Session loader if awaiting user restore in protected layout
  if (!currentUser) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-sky-50/70 to-indigo-50/70 flex flex-col items-center justify-center text-slate-800 space-y-3">
        <Loader2 className="w-10 h-10 animate-spin text-indigo-600" />
        <p className="text-sm font-bold tracking-wide text-slate-700">Memuat Sesi Pengguna...</p>
      </div>
    );
  }

  // If System Maintenance Mode is active and user is NOT Admin, redirect to Maintenance Screen
  if (state?.schoolInfo?.maintenanceMode && currentUser.role !== 'admin') {
    return (
      <Suspense fallback={<RouteChunkFallback />}>
        <MaintenanceScreen onLogout={handleLogoutConfirm} />
        <ToastContainer />
      </Suspense>
    );
  }

  // If user is on portal selection screen, render PortalSelectionView
  if (selectedModule === 'portal') {
    return (
      <Suspense fallback={<RouteChunkFallback />}>
        <PortalSelectionView
          selectedModule={selectedModule}
          onSelectModule={(mod) => {
            scrollToTop({ smooth: true });
            setSelectedModule(mod);
            const liveUser = state?.teachers?.find((t) => t.id === currentUser.id) || currentUser;
            const viewBelongsToModule =
              (mod === 'pengawas' && currentView === 'standalone-supervisor') ||
              (mod === 'sumatif' && ['assessments', 'mass-grading', 'item-analysis', 'raport-sts', 'student-grades', 'berita-acara'].includes(currentView)) ||
              (mod === 'rekap-nilai' && currentView.startsWith('rekap-nilai-')) ||
              (mod === 'manajemen-data' && ['dashboard', 'students', 'teachers', 'classes-subjects', 'academic-calendar', 'jadwal-pelajaran', 'announcements', 'archives', 'feedback-center', 'ai-studio-hub', 'security-center'].includes(currentView)) ||
              (mod === 'bk-hebat' && (currentView === 'bimbingan-konseling' || currentView.startsWith('bk-') || currentView === 'students')) ||
              (mod === 'manajemen-ujian' && (currentView === 'exam-management' || currentView.startsWith('exam-') || currentView.startsWith('cbt-') || currentView === 'proctor-monitor' || currentView === 'berita-acara')) ||
              (mod === 'litnum' && currentView === 'litnum-management') ||
              (mod === 'tugas' && currentView === 'tugas') ||
              (mod === 'kesiswaan' && (currentView === 'kesiswaan' || currentView.startsWith('kesiswaan-') || currentView === 'absensi-mapel' || currentView.startsWith('absensi-mapel-') || currentView === 'jurnal-mengajar' || currentView === 'jadwal-pelajaran')) ||
              (mod === 'supervisi' && currentView.startsWith('supervisi-')) ||
              (mod === 'masukan-saran' && (currentView === 'feedback' || currentView === 'feedback-riwayat' || currentView === 'feedback-center'));

            let nextView = currentView;
            if (!viewBelongsToModule) {
              nextView = 'dashboard';
              if (mod === 'pengawas') {
                nextView = 'standalone-supervisor';
              } else if (mod === 'sumatif') {
                nextView = 'assessments';
              } else if (mod === 'rekap-nilai') {
                nextView = 'rekap-nilai-dashboard';
              } else if (mod === 'manajemen-data') {
                nextView = 'students';
              } else if (mod === 'bk-hebat') {
                nextView = 'bimbingan-konseling';
              } else if (mod === 'manajemen-ujian') {
                nextView = 'exam-management';
              } else if (mod === 'litnum') {
                nextView = 'litnum-management';
              } else if (mod === 'tugas') {
                nextView = 'tugas';
              } else if (mod === 'kesiswaan') {
                nextView = getCanonicalAttendanceView(liveUser);
              } else if (mod === 'supervisi') {
                nextView = 'supervisi-dashboard';
              } else if (mod === 'masukan-saran') {
                const isStrictAdmin = Boolean(liveUser.role === 'admin' || liveUser.isAdmin || liveUser.roles?.includes('admin'));
                nextView = isStrictAdmin ? 'feedback-center' : 'feedback';
              }
              setCurrentView(nextView);
            }
            const target = getPathnameFromModule(mod, nextView, liveUser);
            navigate(target, { replace: true });
          }}
          onLogout={() => setIsLogoutModalOpen(true)}
        />
        {isLogoutModalOpen && (
          <LogoutConfirmModal
            isOpen={isLogoutModalOpen}
            onClose={() => setIsLogoutModalOpen(false)}
            onConfirm={handleLogoutConfirm}
          />
        )}
        <ToastContainer />
      </Suspense>
    );
  }

  const liveCurrentUserForGuard = state?.teachers?.find((t) => t.id === currentUser.id) || currentUser;
  const isSupervisorAccessibleNow =
    isExamSupervisorModeActive(state?.schoolInfo) &&
    canUserAccessSupervisorPortal(liveCurrentUserForGuard, state?.schoolInfo);

  // Standalone View untuk Portal Pengawas Ujian CBT (Terisolasi Penuh Tanpa Sidebar / Menu Manajemen Ujian)
  if ((selectedModule === 'pengawas' || currentView === 'standalone-supervisor') && isSupervisorAccessibleNow) {
    return (
      <Suspense fallback={<RouteChunkFallback />}>
        <StandaloneSupervisorPortal
          onBackToPortal={() => {
            setSelectedModule('portal');
            setCurrentView('dashboard');
            navigate('/portal', { replace: true });
          }}
        />
        {isLogoutModalOpen && (
          <LogoutConfirmModal
            isOpen={isLogoutModalOpen}
            onClose={() => setIsLogoutModalOpen(false)}
            onConfirm={handleLogoutConfirm}
          />
        )}
        <ToastContainer />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col antialiased text-slate-800 overflow-x-clip w-full max-w-full">
      <div className="flex flex-1 min-w-0 w-full">
        {/* Responsive Animated Sidebar */}
        <Sidebar
          mobileOpen={mobileSidebarOpen}
          onCloseMobile={() => setMobileSidebarOpen(false)}
          sidebarHidden={sidebarHidden}
          onToggleSidebar={toggleSidebarHidden}
          onOpenSettings={() => setIsSettingsOpen(true)}
          onOpenDeepLearningGuide={() => setIsDeepLearningOpen(true)}
          onOpenTemplateGuide={() => setIsTemplateGuideOpen(true)}
          onOpenResetConfirm={() => setIsResetModalOpen(true)}
          onInitiateChangeModule={() => setIsChangeModuleModalOpen(true)}
          onInitiateLogout={() => setIsLogoutModalOpen(true)}
        />

        {/* Main Content Area */}
        <div className={`flex-1 flex flex-col min-w-0 w-full transition-all duration-300 ${sidebarHidden ? '' : 'lg:ml-72'}`}>
          {/* Header */}
          <Header
            onOpenMobileMenu={() => setMobileSidebarOpen(true)}
            sidebarHidden={sidebarHidden}
            onToggleSidebar={toggleSidebarHidden}
            onOpenSettings={() => setIsSettingsOpen(true)}
            onOpenDeepLearningGuide={() => setIsDeepLearningOpen(true)}
            onOpenProfileModal={() => setIsProfileModalOpen(true)}
            onInitiateLogout={() => setIsLogoutModalOpen(true)}
            onInitiateChangeModule={() => setIsChangeModuleModalOpen(true)}
          />
          <MobilePhotoBridgeChrome />

          {/* View Container with Smooth Professional Transition */}
          <main className="flex-1 max-w-7xl w-full mx-auto p-3 sm:p-5 lg:p-6 xl:p-8 min-w-0">
            <AnimatePresence mode="wait">
              <motion.div
                key={currentView}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.22, ease: 'easeOut' }}
                className="min-w-0 w-full"
              >
                <ViewErrorBoundary
                  key={currentView}
                  viewName={currentView}
                  onResetViewData={currentView === 'feedback-center' ? clearAllFeedbacks : undefined}
                  onGoHome={() => setCurrentView(currentUser.role === 'kepala_sekolah' ? 'supervisi-dashboard' : 'dashboard')}
                >
                  <Suspense fallback={<RouteChunkFallback />}>
                  {(currentView.startsWith('supervisi-') || (selectedModule === 'supervisi' && currentView === 'dashboard')) && (currentUser.role === 'kepala_sekolah' || currentUser.isKepalaSekolah || currentUser.role === 'admin') && <KepalaSekolahSupervisionView />}
                  {currentView === 'dashboard' && selectedModule !== 'supervisi' && selectedModule !== 'masukan-saran' && (
                    selectedModule === 'rekap-nilai' ? (
                      <RekapNilaiDashboardView />
                    ) : selectedModule === 'manajemen-ujian' ? (
                      <ExamManagementDashboardView />
                    ) : selectedModule === 'litnum' ? (
                      <LitNumManagementView />
                    ) : selectedModule === 'bk-hebat' ? (
                      <BimbinganKonselingView />
                    ) : selectedModule === 'kesiswaan' ? (
                      <StudentAttendanceView
                        initialTab={
                          getCanonicalAttendanceView(liveCurrentUserForGuard) === 'absensi-mapel'
                            ? 'mapel-input'
                            : getCanonicalAttendanceView(liveCurrentUserForGuard) === 'kesiswaan-input'
                            ? 'input'
                            : 'ringkasan'
                        }
                      />
                    ) : selectedModule === 'tugas' ? (
                      <TugasHarianView />
                    ) : (
                      <DashboardOverview />
                    )
                  )}
                  {currentView === 'rekap-nilai-dashboard' && <RekapNilaiDashboardView />}
                  {currentView === 'rekap-nilai-leger' && <RekapNilaiLegerModule initialTab="tab1" />}
                  {currentView === 'rekap-nilai-cp' && <RekapNilaiLegerModule initialTab="tab2" />}
                  {currentView === 'rekap-nilai-erapor' && <RekapNilaiLegerModule initialTab="tab_erapor" />}
                  {currentView === 'rekap-nilai-olahranking' && <RekapNilaiLegerModule initialTab="tab3" />}
                  {currentView === 'rekap-nilai-cetak' && <RekapNilaiLegerModule initialTab="tab4" />}
                  {currentView === 'exam-token' && <ExamTokenView />}
                  {currentView === 'exam-credentials' && <ExamCredentialsView />}
                  {currentView === 'exam-cards' && <ExamCardsView />}
                  {currentView === 'exam-schedules' && <ExamSchedulesView />}
                  {currentView === 'exam-assignments' && <ExamAssignmentsView />}
                  {currentView === 'exam-attendance' && <ExamAttendanceView />}
                  {currentView === 'exam-security' && <ExamSecurityManager />}
                  {currentView === 'cbt-admin-policy' && <AdminExamSecurityPolicyView />}
                  {currentView === 'cbt-operator-session' && <OperatorSessionControlView />}
                  {currentView === 'cbt-proctor-live' && isSupervisorAccessibleNow && <ProctorLiveCommandCenter />}
                  {currentView === 'exam-rooms' && <ExamMultiClassRoomsView />}
                  {currentView === 'exam-proctor-schedules' && <ExamProctorScheduleView />}
                  {currentView === 'exam-proctor-mobile' && isSupervisorAccessibleNow && <MobileProctorMonitorView />}
                  {(currentView === 'proctor-monitor' || currentView === 'exam-proctor-monitor') && isSupervisorAccessibleNow && <ProctorMonitorDashboard />}
                  {currentView === 'mass-grading' && <MassGradingView />}
                  {currentView === 'ljk-asas-scanner' && <LjkAsasScannerStudio />}
                  {currentView === 'assessments' && <AssessmentBankView />}
                  {currentView === 'item-analysis' && <ItemAnalysisView />}
                  {currentView === 'berita-acara' && <BeritaAcaraView />}
                  {currentView === 'raport-sts' && <RaportSTSView />}
                  {currentView === 'student-grades' && <StudentGradesRosterView />}
                  {currentView === 'students' && <MasterStudentsView />}
                  {currentView === 'teachers' && (currentUser.role === 'admin' || currentUser.role === 'operator' || currentUser.role === 'kepala_sekolah') && <MasterTeachersView />}
                  {currentView === 'classes-subjects' && (currentUser.role === 'admin' || currentUser.role === 'operator') && <MasterClassSubjectView />}
                  {(currentView === 'feedback' || currentView === 'feedback-riwayat' || (selectedModule === 'masukan-saran' && currentView !== 'feedback-center')) && (
                    <TeacherFeedbackView initialTab={currentView === 'feedback-riwayat' ? 'riwayat' : 'form'} />
                  )}
                  {currentView === 'feedback-center' && (currentUser.role === 'admin' || currentUser.isAdmin || currentUser.role === 'kepala_sekolah') && <AdminFeedbackManagementView />}
                  {currentView === 'announcements' && (currentUser.role === 'admin' || currentUser.role === 'operator' || currentUser.role === 'kepala_sekolah') && <AdminAnnouncementManagementView />}
                  {currentView === 'ai-studio-hub' && (currentUser.role === 'admin' || currentUser.role === 'operator' || currentUser.role === 'kepala_sekolah') && <AdminDeveloperHub />}
                  {currentView === 'security-center' && (currentUser.role === 'admin' || currentUser.isAdmin) && <AdminSecurityCenterView />}
                  {currentView === 'academic-calendar' && <AcademicCalendarView />}
                  {currentView === 'jadwal-pelajaran' && <ScheduleModuleView />}
                  {currentView === 'archives' && (currentUser.role === 'admin' || currentUser.role === 'operator' || currentUser.role === 'kepala_sekolah') && <ArchivesView />}
                  {(currentView === 'bimbingan-konseling' || currentView.startsWith('bk-')) && <BimbinganKonselingView activeTabFromParent={currentView} />}
                  {currentView === 'litnum-management' && <LitNumManagementView />}
                  {currentView === 'exam-management' && <ExamManagementDashboardView />}
                  {(currentView === 'tugas' || (selectedModule === 'tugas' && currentView !== 'dashboard')) && <TugasHarianView />}
                  {(currentView === 'presensi-siswa' || currentView === 'kesiswaan' || currentView.startsWith('kesiswaan-') || currentView === 'absensi-mapel' || currentView === 'jurnal-mengajar' || currentView.startsWith('absensi-mapel-') || (selectedModule === 'kesiswaan' && currentView !== 'dashboard')) && (
                    <StudentAttendanceView
                      initialTab={
                        currentView === 'absensi-mapel' || currentView === 'jurnal-mengajar'
                          ? 'mapel-input'
                          : currentView === 'absensi-mapel-laporan'
                          ? 'mapel-laporan'
                          : currentView === 'absensi-mapel-riwayat'
                          ? 'mapel-riwayat'
                          : currentView === 'absensi-mapel-rekap'
                          ? 'mapel-rekap'
                          : currentView === 'presensi-siswa' || currentView === 'kesiswaan-input'
                          ? 'input'
                          : currentView === 'kesiswaan-laporan'
                          ? 'laporan'
                          : currentView === 'kesiswaan-rekap'
                          ? 'rekap'
                          : currentView === 'kesiswaan-rawan'
                          ? 'rawan'
                          : 'ringkasan'
                      }
                    />
                  )}
                  </Suspense>
                </ViewErrorBoundary>
              </motion.div>
            </AnimatePresence>
          </main>

          {/* Bottom Disclaimer & Privacy/Help Links */}
          <FooterDisclaimer />
        </div>
      </div>

      {/* Floating Unhide Sidebar Button when sidebar is hidden on Desktop */}
      <AnimatePresence>
        {sidebarHidden && (
          <motion.button
            initial={{ opacity: 0, scale: 0.85, y: 15 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.85, y: 15 }}
            onClick={toggleSidebarHidden}
            className="fixed bottom-6 left-6 z-40 hidden lg:flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-slate-900/90 hover:bg-indigo-600 text-white shadow-2xl border border-slate-700/80 hover:border-indigo-500 font-bold text-xs cursor-pointer transition-all hover:scale-105 active:scale-95 group backdrop-blur-md"
            title="Tampilkan Menu Sidebar (Show Sidebar)"
          >
            <PanelLeftOpen className="w-4 h-4 text-indigo-400 group-hover:text-white transition-colors" />
            <span>Tampilkan Menu</span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* Global Modals (Code-Split Lazy Loading) */}
      <Suspense fallback={null}>
        <AnimatePresence>
          {isSettingsOpen && (
            <SchoolSettingsModal
              isOpen={isSettingsOpen}
              onClose={() => setIsSettingsOpen(false)}
            />
          )}
          {isDeepLearningOpen && (
            <DeepLearningGuideModal
              isOpen={isDeepLearningOpen}
              onClose={() => setIsDeepLearningOpen(false)}
            />
          )}
          {isTemplateGuideOpen && (
            <TemplateGuideModal
              isOpen={isTemplateGuideOpen}
              onClose={() => setIsTemplateGuideOpen(false)}
            />
          )}
          {isProfileModalOpen && (
            <ProfileEditModal
              isOpen={isProfileModalOpen}
              onClose={() => setIsProfileModalOpen(false)}
            />
          )}
          {isLogoutModalOpen && (
            <LogoutConfirmModal
              isOpen={isLogoutModalOpen}
              onClose={() => setIsLogoutModalOpen(false)}
              onConfirm={handleLogoutConfirm}
            />
          )}
          {isChangeModuleModalOpen && (
            <ChangeModuleConfirmModal
              isOpen={isChangeModuleModalOpen}
              onClose={() => setIsChangeModuleModalOpen(false)}
              onConfirm={handleChangeModuleConfirm}
            />
          )}
          {isResetModalOpen && (
            <ResetConfirmModal
              isOpen={isResetModalOpen}
              onClose={() => setIsResetModalOpen(false)}
            />
          )}
          {digitalVerificationData && (
            <DigitalVerificationModal
              data={digitalVerificationData}
              onClose={() => setDigitalVerificationData(null)}
            />
          )}
        </AnimatePresence>
      </Suspense>

      {/* Global Loading & Network Status Indicator */}
      <GlobalLoadingIndicator />

      {/* Toast Notification Container */}
      <ToastContainer />

      {/* Automatic Chrome/PC PWA Install Prompt */}
      <ChromePCAutoInstallPrompt />
    </div>
  );
};

function isMobileScannerModeActive(): boolean {
  if (typeof window === 'undefined') return false;
  const rawSearch = (window.location.search || '').replace(/&amp;/gi, '&');
  const searchMode = new URLSearchParams(rawSearch).get('mode');
  if (searchMode === 'mobile-upload' || searchMode === 'scanner') return true;
  if (window.location.hash) {
    const hashRaw = window.location.hash.replace(/&amp;/gi, '&');
    const hashQuery = hashRaw.includes('?')
      ? hashRaw.slice(hashRaw.indexOf('?'))
      : `?${hashRaw.replace(/^#/, '')}`;
    const hashMode = new URLSearchParams(hashQuery).get('mode');
    if (hashMode === 'mobile-upload' || hashMode === 'scanner') return true;
  }
  return false;
}

const AppContent: React.FC = () => {
  const location = useLocation();
  const { state, loading } = useApp();
  const isMobileUpload = isMobileScannerModeActive();

  // Automatically scroll smoothly to top on public route transitions
  useAutoScrollToTop([location.pathname], { smooth: true });

  // Dynamically synchronize document title, description, canonical, OpenGraph & Twitter metadata
  useEffect(() => {
    applyDocumentSeoMetadata(location.pathname, state?.schoolInfo?.namaSekolah);
  }, [location.pathname, state?.schoolInfo?.namaSekolah]);

  if (isMobileUpload) {
    return (
      <Suspense fallback={<RouteChunkFallback />}>
        <MobileUploadView />
      </Suspense>
    );
  }

  if (loading && !state) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-sky-50/70 to-indigo-50/70 flex flex-col items-center justify-center text-slate-800 space-y-3">
        <Loader2 className="w-10 h-10 animate-spin text-indigo-600" />
        <p className="text-sm font-bold tracking-wide text-slate-700">Memuat Sistem SiMantri (Sistem Informasi &amp; Manajemen Akademik SMAN 3 Tumijajar)...</p>
      </div>
    );
  }

  return (
    <Suspense fallback={<RouteChunkFallback />}>
    <Routes>
      {/* 1. Public Landing & General Staff Logins */}
      <Route path="/" element={<Navigate to="/welcome" replace />} />
      <Route
        path="/welcome"
        element={
          <>
            <RoleGatewayView />
            <ToastContainer />
          </>
        }
      />
      {/* Unified Staff Login (/login, /login-gtk, /login-admin) */}
      <Route
        path="/login"
        element={
          (() => {
            const params = new URLSearchParams(window.location.search);
            const role = params.get('role');
            if (role === 'admin') {
              return (
                <>
                  <LoginAdminView />
                  <ToastContainer />
                </>
              );
            }
            return (
              <>
                <LoginGtkView />
                <ToastContainer />
              </>
            );
          })()
        }
      />
      <Route
        path="/login-admin"
        element={
          <>
            <LoginAdminView />
            <ToastContainer />
          </>
        }
      />
      <Route
        path="/login-gtk"
        element={
          <>
            <LoginGtkView />
            <ToastContainer />
          </>
        }
      />
      <Route path="/login-guru" element={<Navigate to="/login-gtk" replace />} />
      <Route path="/portal-login" element={<Navigate to="/login" replace />} />

      {/* 2. Dedicated Public Login Page Khusus Peserta Didik (/siswa/login) */}
      <Route
        path="/siswa/login"
        element={
          <ProtectedRoute authType="siswa">
            <StudentPortalView initialMode="default" />
            <ToastContainer />
          </ProtectedRoute>
        }
      />
      <Route path="/portal-siswa/login" element={<Navigate to="/siswa/login" replace />} />

      {/* 3. Protected Student Routes (/siswa, /siswa/*, /cbt-online, /portal-siswa, /ujian-litnum) */}
      <Route
        path="/siswa"
        element={
          <ProtectedRoute authType="siswa" allowedRoles={['siswa', 'admin', 'operator', 'guru', 'kepala_sekolah']}>
            <StudentPortalView initialMode="default" />
            <ToastContainer />
          </ProtectedRoute>
        }
      />
      <Route
        path="/siswa/dashboard"
        element={
          <ProtectedRoute authType="siswa" allowedRoles={['siswa', 'admin', 'operator', 'guru', 'kepala_sekolah']}>
            <StudentPortalView initialMode="default" />
            <ToastContainer />
          </ProtectedRoute>
        }
      />
      <Route
        path="/siswa/cbt-umum"
        element={
          <ProtectedRoute authType="siswa" allowedRoles={['siswa', 'admin', 'operator', 'guru', 'kepala_sekolah']}>
            <StudentPortalView initialMode="default" />
            <ToastContainer />
          </ProtectedRoute>
        }
      />
      <Route
        path="/siswa/litnum"
        element={
          <ProtectedRoute authType="siswa" allowedRoles={['siswa', 'admin', 'operator', 'guru', 'kepala_sekolah']}>
            <StudentPortalView initialMode="litnum" />
            <ToastContainer />
          </ProtectedRoute>
        }
      />
      <Route
        path="/siswa/profil"
        element={
          <ProtectedRoute authType="siswa" allowedRoles={['siswa', 'admin', 'operator', 'guru', 'kepala_sekolah']}>
            <StudentPortalView initialMode="default" />
            <ToastContainer />
          </ProtectedRoute>
        }
      />
      <Route
        path="/siswa/:subPath/*"
        element={
          <ProtectedRoute authType="siswa" allowedRoles={['siswa', 'admin', 'operator', 'guru', 'kepala_sekolah']}>
            <StudentPortalView initialMode="default" />
            <ToastContainer />
          </ProtectedRoute>
        }
      />
      <Route
        path="/cbt-online"
        element={
          <ProtectedRoute authType="siswa" allowedRoles={['siswa', 'admin', 'operator', 'guru', 'kepala_sekolah']}>
            <StudentPortalView initialMode="default" />
            <ToastContainer />
          </ProtectedRoute>
        }
      />
      <Route
        path="/portal-siswa"
        element={
          <ProtectedRoute authType="siswa" allowedRoles={['siswa', 'admin', 'operator', 'guru', 'kepala_sekolah']}>
            <StudentPortalView initialMode="default" />
            <ToastContainer />
          </ProtectedRoute>
        }
      />
      <Route
        path="/ujian-litnum"
        element={
          <ProtectedRoute authType="siswa" allowedRoles={['siswa', 'admin', 'operator', 'guru', 'kepala_sekolah']}>
            <StudentPortalView initialMode="litnum" />
            <ToastContainer />
          </ProtectedRoute>
        }
      />

      {/* 4. Protected Admin Routes (/admin/*) */}
      <Route
        path="/admin/*"
        element={
          <ProtectedRoute authType="staff" allowedRoles={['admin', 'operator']}>
            <MainAppLayout />
          </ProtectedRoute>
        }
      />

      {/* 5. Protected Operator Routes (/operator/*) */}
      <Route
        path="/operator/*"
        element={
          <ProtectedRoute authType="staff" allowedRoles={['admin', 'operator']}>
            <MainAppLayout />
          </ProtectedRoute>
        }
      />

      {/* 6. Protected GTK / Guru Routes (/gtk/* & /guru/*) */}
      <Route
        path="/gtk/*"
        element={
          <ProtectedRoute authType="staff" allowedRoles={['guru', 'gtk', 'admin', 'operator', 'kepala_sekolah', 'kesiswaan']}>
            <MainAppLayout />
          </ProtectedRoute>
        }
      />
      <Route path="/guru/*" element={<Navigate to="/gtk/dashboard" replace />} />

      {/* 7. Proctor Monitor Routes (/pengawas, /pengawas/*, /pengawas-cbt) */}
      <Route
        path="/pengawas-cbt"
        element={
          <ProtectedRoute authType="staff" requireSupervisorMode>
            <div className="min-h-screen bg-slate-100 flex flex-col justify-center items-center p-2 sm:p-4 lg:p-6">
              <div className="w-full max-w-7xl">
                <MobileProctorMonitorView />
              </div>
              <ToastContainer />
            </div>
          </ProtectedRoute>
        }
      />
      <Route path="/monitor-pengawas" element={<Navigate to="/pengawas/monitoring-ujian" replace />} />
      <Route path="/pengawas" element={<Navigate to="/pengawas/monitoring-ujian" replace />} />
      <Route path="/pengawas/dashboard" element={<Navigate to="/pengawas/monitoring-ujian" replace />} />
      <Route
        path="/pengawas/monitoring-ujian"
        element={
          <ProtectedRoute authType="staff" requireSupervisorMode>
            <div className="min-h-screen bg-slate-100 flex flex-col justify-center items-center p-2 sm:p-4 lg:p-6">
              <div className="w-full max-w-7xl">
                <MobileProctorMonitorView />
              </div>
              <ToastContainer />
            </div>
          </ProtectedRoute>
        }
      />
      <Route
        path="/pengawas/:subPath"
        element={
          <ProtectedRoute authType="staff" requireSupervisorMode>
            <div className="min-h-screen bg-slate-100 flex flex-col justify-center items-center p-2 sm:p-4 lg:p-6">
              <div className="w-full max-w-7xl">
                <MobileProctorMonitorView />
              </div>
              <ToastContainer />
            </div>
          </ProtectedRoute>
        }
      />

      {/* 8. All Other Protected Internal Staff Routes */}
      <Route
        path="/*"
        element={
          <ProtectedRoute authType="staff">
            <MainAppLayout />
          </ProtectedRoute>
        }
      />
    </Routes>
    </Suspense>
  );
};

export default function App() {
  if (isMobileScannerModeActive()) {
    return (
      <Suspense fallback={<RouteChunkFallback />}>
        <MobileUploadView />
      </Suspense>
    );
  }

  return (
    <LanguageProvider>
      <AppProvider>
        <AutosaveProvider>
          <BrowserRouter>
            <MobilePhotoBridgeProvider>
              <AppContent />
            </MobilePhotoBridgeProvider>
          </BrowserRouter>
        </AutosaveProvider>
      </AppProvider>
    </LanguageProvider>
  );
}
