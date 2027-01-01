import React, { useState, useMemo, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import {
  AttendanceStatusCode,
  ATTENDANCE_STATUS,
  HariMengajar,
  JadwalMengajarItem,
  JurnalMengajarRecord,
  AbsensiMapelDetailRecord,
  TeacherPresenceValidationStatus,
} from '../types';
import {
  getAccessibleSubjectsForTeacher,
  getAccessibleClassesForSubject,
  getUserAttendanceCapabilities,
  isJournalOwnedByTeacher,
} from '../utils/attendanceAccessHelper';
import {
  getIndonesianDayName,
  buildJurnalCompositeId,
  findExistingJurnal,
  getNextPertemuanKe,
  findDailyAttendanceDoc,
  getDailyCrossCheckForStudent,
  computeSubjectSemesterRecap,
  filterSchedulesForTeacherAndDay,
  buildScheduleId,
  buildSubjectJournalDetailedReports,
  detectCurrentSchoolHourSlot,
} from '../utils/integratedAttendanceService';
import { isClassMatch, cleanCanonicalClass } from '../utils/classHelper';
import {
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  History,
  Info,
  Plus,
  Printer,
  Save,
  Search,
  Trash2,
  UserX,
  Users,
  AlertTriangle,
  X,
  BarChart3,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import AutoResizeTextarea from './AutoResizeTextarea';

interface SubjectJournalAttendanceTabProps {
  initialSubTab?: 'input' | 'riwayat' | 'rekap' | 'laporan';
}

const HARI_OPTIONS: HariMengajar[] = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const JAM_KE_PRESETS = ['1-2', '3-4', '5-6', '7-8', '9-10', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];

const isSubjectPresent = (status?: AttendanceStatusCode | string): boolean =>
  status !== 'A' && status !== 'S' && status !== 'I';

const normalizeSubjectStatus = (status?: AttendanceStatusCode | string): AttendanceStatusCode =>
  isSubjectPresent(status) ? 'H' : 'A';

export const SubjectJournalAttendanceTab: React.FC<SubjectJournalAttendanceTabProps> = ({
  initialSubTab = 'input',
}) => {
  const {
    state,
    currentUser,
    saveJurnalWithAbsensiMapel,
    deleteJurnalMengajar,
    saveJadwalMengajar,
    deleteJadwalMengajar,
    showToast,
    setCurrentView,
    setSelectedModule,
  } = useApp();

  const [subTab, setSubTab] = useState<'input' | 'riwayat' | 'rekap' | 'laporan'>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const handleSwitchSubTab = (nextTab: 'input' | 'riwayat' | 'rekap' | 'laporan') => {
    setSubTab(nextTab);
    setSelectedModule('kesiswaan');
    setCurrentView(
      nextTab === 'laporan'
        ? 'absensi-mapel-laporan'
        : nextTab === 'riwayat'
        ? 'absensi-mapel-riwayat'
        : nextTab === 'rekap'
        ? 'absensi-mapel-rekap'
        : 'absensi-mapel'
    );
  };

  const capabilities = useMemo(
    () =>
      getUserAttendanceCapabilities(
        currentUser,
        state.classes || [],
        state.subjects || [],
        state.jadwalMengajar || []
      ),
    [currentUser, state.classes, state.subjects, state.jadwalMengajar]
  );

  const accessibleSubjects = useMemo(
    () => getAccessibleSubjectsForTeacher(currentUser, state.subjects || [], state.jadwalMengajar || []),
    [currentUser, state.subjects, state.jadwalMengajar]
  );

  const defaultTahunAjaran = state.schoolInfo?.tahunAjaranAktif || '2026/2027';
  const defaultSemester: 'Ganjil' | 'Genap' = state.schoolInfo?.semesterAktif || 'Ganjil';
  const todayISO = useMemo(() => new Date().toISOString().split('T')[0], []);

  // ============================================================================
  // SUB-TAB 1 STATE: INPUT ABSENSI MAPEL & JURNAL MENGAJAR
  // ============================================================================
  const [tahunAjaran, setTahunAjaran] = useState<string>(defaultTahunAjaran);
  const [semester, setSemester] = useState<'Ganjil' | 'Genap'>(defaultSemester);

  useEffect(() => {
    setTahunAjaran(defaultTahunAjaran);
    setSemester(defaultSemester);
  }, [defaultTahunAjaran, defaultSemester]);
  const [tanggal, setTanggal] = useState<string>(todayISO);
  const [selectedMapelId, setSelectedMapelId] = useState<string>(() => accessibleSubjects[0]?.id || '');
  const [selectedKelasName, setSelectedKelasName] = useState<string>('');
  const [jamKe, setJamKe] = useState<string>('1-2');
  const [pertemuanKe, setPertemuanKe] = useState<number>(1);
  const [materiPokok, setMateriPokok] = useState<string>('');
  const [catatanKhusus, setCatatanKhusus] = useState<string>('');
  const [statusValidasiGuru, setStatusValidasiGuru] =
    useState<TeacherPresenceValidationStatus>('Hadir Mengajar');
  const [selectedJadwalId, setSelectedJadwalId] = useState<string | undefined>(undefined);
  const [studentSearch, setStudentSearch] = useState<string>('');

  const [attendanceMap, setAttendanceMap] = useState<
    Record<string, { status: AttendanceStatusCode; keterangan: string }>
  >({});
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Selected subject object
  const activeSubject = useMemo(
    () =>
      accessibleSubjects.find((s) => s.id === selectedMapelId || s.nama === selectedMapelId) ||
      accessibleSubjects[0] ||
      null,
    [accessibleSubjects, selectedMapelId]
  );

  useEffect(() => {
    if (activeSubject && selectedMapelId !== activeSubject.id) {
      setSelectedMapelId(activeSubject.id);
    }
  }, [activeSubject, selectedMapelId]);

  const accessibleClasses = useMemo(
    () =>
      getAccessibleClassesForSubject(
        currentUser,
        activeSubject,
        state.classes || [],
        state.jadwalMengajar || []
      ),
    [currentUser, activeSubject, state.classes, state.jadwalMengajar]
  );

  useEffect(() => {
    if (accessibleClasses.length > 0) {
      const stillValid = accessibleClasses.some((c) => isClassMatch(c.nama, selectedKelasName));
      if (!selectedKelasName || !stillValid) {
        setSelectedKelasName(accessibleClasses[0].nama);
      }
    }
  }, [accessibleClasses, selectedKelasName]);

  const activeClassObj = useMemo(
    () => accessibleClasses.find((c) => isClassMatch(c.nama, selectedKelasName)) || null,
    [accessibleClasses, selectedKelasName]
  );

  // Quick handoff from "Jadwal Mengajar Saya" (fills class, subject & period automatically)
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('simantri_quick_absensi_target');
      if (!raw) return;
      const target = JSON.parse(raw) as {
        classId?: string;
        className?: string;
        subjectId?: string;
        subjectName?: string;
        periodNumber?: string;
      };
      if (target.subjectId || target.subjectName) {
        const matchedSubj = accessibleSubjects.find(
          (s) =>
            (target.subjectId && s.id === target.subjectId) ||
            (target.subjectName && s.nama.toLowerCase() === target.subjectName.toLowerCase())
        );
        if (matchedSubj) setSelectedMapelId(matchedSubj.id);
      }
      if (target.className) {
        setSelectedKelasName(target.className);
      }
      if (target.periodNumber) {
        setJamKe(String(target.periodNumber));
      }
      sessionStorage.removeItem('simantri_quick_absensi_target');
    } catch {}
  }, [accessibleSubjects]);

  const dayName = useMemo(() => getIndonesianDayName(tanggal), [tanggal]);

  // Quick-Pick Schedules for selected Date's Weekday
  const todaySchedules = useMemo(
    () =>
      filterSchedulesForTeacherAndDay(
        state.jadwalMengajar,
        currentUser,
        dayName,
        state.subjects || [],
        state.classes || []
      ),
    [state.jadwalMengajar, currentUser, dayName, state.subjects, state.classes]
  );

  // Class Students Roster
  const classStudents = useMemo(() => {
    if (!selectedKelasName) return [];
    return [...(state.students || [])]
      .filter((s) => isClassMatch(s.kelas, selectedKelasName))
      .sort((a, b) => (a.noUrut || 999) - (b.noUrut || 999) || a.nama.localeCompare(b.nama, 'id'));
  }, [state.students, selectedKelasName]);

  // Existing Journal Detection (Anti-Duplication -> Edit Mode)
  const existingJurnal = useMemo(() => {
    if (!activeSubject || !selectedKelasName || !tanggal || !jamKe) return undefined;
    return findExistingJurnal(state.jurnalMengajar, {
      tahunAjaran,
      semester,
      tanggal,
      kelasName: selectedKelasName,
      mapelName: activeSubject.nama,
      jamKe,
    });
  }, [state.jurnalMengajar, tahunAjaran, semester, tanggal, selectedKelasName, activeSubject, jamKe]);

  // Smart Cross-Check against Daily Attendance on the same date & class
  const sameDayDailyDoc = useMemo(
    () => findDailyAttendanceDoc(state.dailyAttendances, tanggal, selectedKelasName, state.classes || []),
    [state.dailyAttendances, tanggal, selectedKelasName, state.classes]
  );

  const dailyNonPresentAlerts = useMemo(() => {
    if (!sameDayDailyDoc || !sameDayDailyDoc.records) return [];
    return sameDayDailyDoc.records.filter((r) => r.status !== 'H');
  }, [sameDayDailyDoc]);

  // Hydrate form & student marks when session context or existingJurnal changes
  useEffect(() => {
    if (existingJurnal) {
      setPertemuanKe(existingJurnal.pertemuanKe || 1);
      setMateriPokok(existingJurnal.materiPokok || '');
      setCatatanKhusus(existingJurnal.catatanKhusus || '');
      setStatusValidasiGuru(existingJurnal.statusValidasiGuru || 'Hadir Mengajar');
      setSelectedJadwalId(existingJurnal.jadwalId);

      const sessionDetails = (state.absensiMapelDetails || []).filter(
        (d) => d.jurnalId === existingJurnal.id
      );
      const nextMap: Record<string, { status: AttendanceStatusCode; keterangan: string }> = {};
      classStudents.forEach((st) => {
        const found = sessionDetails.find((d) => d.siswaId === st.id);
        nextMap[st.id] = {
          status: normalizeSubjectStatus(found?.status),
          keterangan: found?.keterangan || '',
        };
      });
      setAttendanceMap(nextMap);
    } else {
      const nextPert = activeSubject && selectedKelasName
        ? getNextPertemuanKe(state.jurnalMengajar, tahunAjaran, semester, selectedKelasName, activeSubject.nama)
        : 1;
      setPertemuanKe(nextPert);
      setMateriPokok('');
      setCatatanKhusus('');
      setStatusValidasiGuru('Hadir Mengajar');

      const nextMap: Record<string, { status: AttendanceStatusCode; keterangan: string }> = {};
      classStudents.forEach((st) => {
        nextMap[st.id] = { status: 'H', keterangan: '' };
      });
      setAttendanceMap(nextMap);
    }
  }, [
    existingJurnal?.id,
    activeSubject?.id,
    selectedKelasName,
    tanggal,
    jamKe,
    tahunAjaran,
    semester,
    classStudents.length,
  ]);

  const handleSelectQuickSchedule = (sched: JadwalMengajarItem) => {
    const matchedSubj = accessibleSubjects.find(
      (s) => s.id === sched.mapelId || s.nama.toLowerCase() === sched.mapelName.toLowerCase()
    );
    if (matchedSubj) setSelectedMapelId(matchedSubj.id);
    setSelectedKelasName(sched.kelasName);
    setJamKe(sched.jamKe);
    setSelectedJadwalId(sched.id);
  };

  const handleSetAllHadir = () => {
    const next: Record<string, { status: AttendanceStatusCode; keterangan: string }> = {};
    classStudents.forEach((st) => {
      next[st.id] = { status: 'H', keterangan: attendanceMap[st.id]?.keterangan || '' };
    });
    setAttendanceMap(next);
    showToast('Semua Ada (✓)', `Seluruh ${classStudents.length} siswa di ${selectedKelasName} ditandai Ada di kelas (✓).`, 'info');
  };

  const handleSyncFromDailyAttendance = () => {
    if (!sameDayDailyDoc) return;
    const next = { ...attendanceMap };
    let markedAbsentCount = 0;
    classStudents.forEach((st) => {
      const rec = sameDayDailyDoc.records.find((r) => r.studentId === st.id);
      if (rec && rec.status !== 'H') {
        const dailyLabel = ATTENDANCE_STATUS[rec.status]?.label || rec.status;
        if (rec.status === 'T') {
          next[st.id] = {
            status: 'H',
            keterangan: rec.keterangan || `Info Harian: ${dailyLabel}`,
          };
        } else {
          next[st.id] = {
            status: 'A',
            keterangan: rec.keterangan || `Info Harian: ${dailyLabel}`,
          };
          markedAbsentCount++;
        }
      }
    });
    setAttendanceMap(next);
    showToast(
      'Referensi Harian Diterapkan',
      markedAbsentCount > 0
        ? `${markedAbsentCount} siswa tidak hadir pada Absensi Harian ditandai Tidak Ada (✗) di sesi ini.`
        : 'Seluruh siswa tercatat hadir di Absensi Harian hari ini.',
      'info'
    );
  };

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return classStudents;
    return classStudents.filter(
      (s) =>
        s.nama.toLowerCase().includes(q) ||
        (s.nisn && s.nisn.includes(q))
    );
  }, [classStudents, studentSearch]);

  const sessionStats = useMemo(() => {
    let ada = 0, tidakAda = 0;
    classStudents.forEach((st) => {
      const code = attendanceMap[st.id]?.status || 'H';
      if (isSubjectPresent(code)) ada++;
      else tidakAda++;
    });
    const total = classStudents.length;
    const pct = total > 0 ? Math.round((ada / total) * 100) : 0;
    return { total, ada, tidakAda, pct };
  }, [classStudents, attendanceMap]);

  const handleSaveSession = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeSubject || !selectedKelasName) {
      showToast('Data Belum Lengkap', 'Pilih Mata Pelajaran dan Kelas terlebih dahulu.', 'warning');
      return;
    }
    if (!materiPokok.trim()) {
      showToast('Materi Pokok Wajib Diisi', 'Isi Materi Pokok / Kompetensi Dasar sebelum menyimpan.', 'warning');
      return;
    }
    if (classStudents.length === 0) {
      showToast('Siswa Kosong', `Tidak ditemukan data siswa di kelas ${selectedKelasName}.`, 'warning');
      return;
    }

    setIsSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const jurnalId =
        existingJurnal?.id ||
        buildJurnalCompositeId({
          tahunAjaran,
          semester,
          tanggal,
          kelas: selectedKelasName,
          mapel: activeSubject.nama,
          jamKe,
        });

      const jurnalRecord: JurnalMengajarRecord = {
        id: jurnalId,
        tahunAjaran,
        semester,
        tanggal,
        hari: dayName,
        kelasId: activeClassObj?.id || cleanCanonicalClass(selectedKelasName),
        kelasName: selectedKelasName,
        mapelId: activeSubject.id,
        mapelName: activeSubject.nama,
        guruId: existingJurnal?.guruId || currentUser?.id || 'guru',
        guruName: existingJurnal?.guruName || currentUser?.nama || 'Guru Mapel',
        jadwalId: selectedJadwalId,
        jamKe: jamKe.trim() || '1-2',
        pertemuanKe: Number(pertemuanKe) || 1,
        materiPokok: materiPokok.trim(),
        catatanKhusus: catatanKhusus.trim(),
        statusValidasiGuru,
        totalSiswa: sessionStats.total,
        jumlahHadir: sessionStats.ada,
        jumlahSakit: 0,
        jumlahIzin: 0,
        jumlahAlpha: sessionStats.tidakAda,
        jumlahTerlambat: 0,
        createdAt: existingJurnal?.createdAt || nowIso,
        updatedAt: nowIso,
        updatedBy: currentUser?.nama || 'Guru',
      };

      const details: AbsensiMapelDetailRecord[] = classStudents.map((st) => {
        const entry = attendanceMap[st.id] || { status: 'H', keterangan: '' };
        return {
          id: `${jurnalId}__${st.id}`,
          jurnalId,
          tahunAjaran,
          semester,
          tanggal,
          kelasId: activeClassObj?.id || cleanCanonicalClass(selectedKelasName),
          kelasName: selectedKelasName,
          mapelId: activeSubject.id,
          mapelName: activeSubject.nama,
          siswaId: st.id,
          siswaNama: st.nama,
          nisn: st.nisn,
          noUrut: st.noUrut,
          jenisKelamin: st.jenisKelamin,
          status: normalizeSubjectStatus(entry.status),
          keterangan: entry.keterangan?.trim() || undefined,
          updatedAt: nowIso,
        };
      });

      await saveJurnalWithAbsensiMapel({ jurnal: jurnalRecord, details });
    } finally {
      setIsSaving(false);
    }
  };

  // ============================================================================
  // SCHEDULE MANAGEMENT MODAL (JADWAL MENGAJAR)
  // ============================================================================
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [schedHari, setSchedHari] = useState<HariMengajar>('Senin');
  const [schedMapelId, setSchedMapelId] = useState<string>('');
  const [schedKelasId, setSchedKelasId] = useState<string>('');
  const [schedJamKe, setSchedJamKe] = useState<string>('1-2');

  const openScheduleModal = () => {
    setSchedMapelId(activeSubject?.id || accessibleSubjects[0]?.id || '');
    setSchedKelasId(activeClassObj?.id || accessibleClasses[0]?.id || '');
    setSchedHari((HARI_OPTIONS.includes(dayName as HariMengajar) ? dayName : 'Senin') as HariMengajar);
    setIsScheduleModalOpen(true);
  };

  const handleAddSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const sbj = accessibleSubjects.find((s) => s.id === schedMapelId) || state.subjects.find((s) => s.id === schedMapelId);
    const cls = state.classes.find((c) => c.id === schedKelasId);
    if (!sbj || !cls || !currentUser) return;

    const item: JadwalMengajarItem = {
      id: buildScheduleId({
        guruId: currentUser.id,
        mapelId: sbj.id,
        kelasId: cls.id,
        hari: schedHari,
        jamKe: schedJamKe,
      }),
      tahunAjaran,
      semester,
      guruId: currentUser.id,
      guruName: currentUser.nama,
      mapelId: sbj.id,
      mapelName: sbj.nama,
      kelasId: cls.id,
      kelasName: cls.nama,
      hari: schedHari,
      jamKe: schedJamKe.trim() || '1-2',
    };
    await saveJadwalMengajar(item);
  };

  const mySchedules = useMemo(() => {
    return (state.jadwalMengajar || []).filter((j) =>
      capabilities.isAdminOrOperator || capabilities.isKepalaSekolah
        ? true
        : j.guruId === currentUser?.id
    );
  }, [state.jadwalMengajar, capabilities, currentUser]);

  // ============================================================================
  // SUB-TAB 2: RIWAYAT JURNAL MENGAJAR
  // ============================================================================
  const [riwayatKelasFilter, setRiwayatKelasFilter] = useState<string>('ALL');
  const [riwayatMapelFilter, setRiwayatMapelFilter] = useState<string>('ALL');
  const [riwayatTanggalFilter, setRiwayatTanggalFilter] = useState<string>('');
  const [riwayatSearch, setRiwayatSearch] = useState<string>('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const isGlobalSubjectSupervisor =
    capabilities.isAdminOrOperator || capabilities.isKepalaSekolah;

  const filteredJournals = useMemo(() => {
    return [...(state.jurnalMengajar || [])]
      .filter((j) => {
        if (!isGlobalSubjectSupervisor) {
          if (!isJournalOwnedByTeacher(j, currentUser)) return false;
        }
        if (riwayatKelasFilter !== 'ALL' && !isClassMatch(j.kelasName, riwayatKelasFilter)) {
          return false;
        }
        if (
          riwayatMapelFilter !== 'ALL' &&
          j.mapelName.toLowerCase() !== riwayatMapelFilter.toLowerCase()
        ) {
          return false;
        }
        if (riwayatTanggalFilter && j.tanggal !== riwayatTanggalFilter) {
          return false;
        }
        if (riwayatSearch.trim()) {
          const q = riwayatSearch.toLowerCase();
          const match =
            j.materiPokok.toLowerCase().includes(q) ||
            j.kelasName.toLowerCase().includes(q) ||
            j.mapelName.toLowerCase().includes(q) ||
            j.guruName.toLowerCase().includes(q);
          if (!match) return false;
        }
        return true;
      })
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal) || b.updatedAt.localeCompare(a.updatedAt));
  }, [
    state.jurnalMengajar,
    isGlobalSubjectSupervisor,
    currentUser,
    riwayatKelasFilter,
    riwayatMapelFilter,
    riwayatTanggalFilter,
    riwayatSearch,
  ]);

  const handleOpenJournalInEditMode = (j: JurnalMengajarRecord) => {
    setTahunAjaran(j.tahunAjaran);
    setSemester(j.semester);
    setTanggal(j.tanggal);
    const sbj = accessibleSubjects.find(
      (s) => s.id === j.mapelId || s.nama.toLowerCase() === j.mapelName.toLowerCase()
    );
    if (sbj) setSelectedMapelId(sbj.id);
    setSelectedKelasName(j.kelasName);
    setJamKe(j.jamKe);
    handleSwitchSubTab('input');
    showToast('Mode Edit Dibuka', `Memuat jurnal ${j.mapelName} (${j.kelasName} · ${j.tanggal}).`, 'info');
  };

  const handleExportRiwayatExcel = () => {
    const rows = filteredJournals.map((j, idx) => ({
      No: idx + 1,
      Tanggal: j.tanggal,
      Hari: j.hari,
      Jam_Ke: j.jamKe,
      Pertemuan_Ke: j.pertemuanKe,
      Kelas: j.kelasName,
      Mata_Pelajaran: j.mapelName,
      Guru_Pengampu: j.guruName,
      Status_Guru: j.statusValidasiGuru,
      Materi_Pokok: j.materiPokok,
      Catatan_Khusus: j.catatanKhusus || '-',
      Ada_Ceklis: (j.jumlahHadir ?? 0) + (j.jumlahTerlambat ?? 0),
      Tidak_Ada_Silang: (j.jumlahAlpha ?? 0) + (j.jumlahSakit ?? 0) + (j.jumlahIzin ?? 0),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Jurnal Mengajar');
    XLSX.writeFile(wb, `Jurnal_Mengajar_${todayISO}.xlsx`);
    showToast('Ekspor Berhasil', 'Riwayat Jurnal Mengajar telah diunduh (.xlsx).', 'success');
  };

  // ============================================================================
  // SUB-TAB 3: REKAPITULASI 1 SEMESTER PER MATA PELAJARAN
  // ============================================================================
  const [rekapTahunAjaran, setRekapTahunAjaran] = useState<string>(defaultTahunAjaran);
  const [rekapSemester, setRekapSemester] = useState<'Ganjil' | 'Genap'>(defaultSemester);

  useEffect(() => {
    setRekapTahunAjaran(defaultTahunAjaran);
    setRekapSemester(defaultSemester);
  }, [defaultTahunAjaran, defaultSemester]);
  const [rekapMapelId, setRekapMapelId] = useState<string>(() => accessibleSubjects[0]?.id || '');
  const [rekapKelasName, setRekapKelasName] = useState<string>('');

  const rekapSubject = useMemo(
    () =>
      accessibleSubjects.find((s) => s.id === rekapMapelId || s.nama === rekapMapelId) ||
      accessibleSubjects[0] ||
      null,
    [accessibleSubjects, rekapMapelId]
  );

  const rekapClasses = useMemo(
    () =>
      getAccessibleClassesForSubject(
        currentUser,
        rekapSubject,
        state.classes || [],
        state.jadwalMengajar || []
      ),
    [currentUser, rekapSubject, state.classes, state.jadwalMengajar]
  );

  useEffect(() => {
    if (rekapClasses.length > 0) {
      const ok = rekapClasses.some((c) => isClassMatch(c.nama, rekapKelasName));
      if (!rekapKelasName || !ok) {
        setRekapKelasName(rekapClasses[0].nama);
      }
    }
  }, [rekapClasses, rekapKelasName]);

  const semesterRecap = useMemo(() => {
    if (!rekapSubject || !rekapKelasName) {
      return { rows: [], totalPertemuan: 0, rataRataKehadiran: 0 };
    }
    return computeSubjectSemesterRecap({
      students: state.students || [],
      journals: state.jurnalMengajar || [],
      details: state.absensiMapelDetails || [],
      tahunAjaran: rekapTahunAjaran,
      semester: rekapSemester,
      kelasName: rekapKelasName,
      mapelName: rekapSubject.nama,
      ownerGuruId: !isGlobalSubjectSupervisor ? currentUser?.id : undefined,
      ownerGuruName: !isGlobalSubjectSupervisor ? currentUser?.nama : undefined,
    });
  }, [
    state.students,
    state.jurnalMengajar,
    state.absensiMapelDetails,
    rekapTahunAjaran,
    rekapSemester,
    rekapKelasName,
    rekapSubject,
    isGlobalSubjectSupervisor,
    currentUser,
  ]);

  const criticalStudentsCount = useMemo(
    () => semesterRecap.rows.filter((r) => r.totalPertemuan > 0 && r.persentase < 75).length,
    [semesterRecap]
  );

  // ============================================================================
  // SUB-TAB 4: LAPORAN MAPEL & JAM INI (MATERI POKOK, HADIR, TIDAK HADIR & ALASAN)
  // ============================================================================
  const [laporanTanggal, setLaporanTanggal] = useState<string>(todayISO);
  const [laporanJamKeFilter, setLaporanJamKeFilter] = useState<string>('ALL');
  const [laporanKelasFilter, setLaporanKelasFilter] = useState<string>('ALL');
  const [laporanMapelFilter, setLaporanMapelFilter] = useState<string>('ALL');
  const [laporanOnlyAbsent, setLaporanOnlyAbsent] = useState<boolean>(false);

  const detectedCurrentHour = useMemo(() => detectCurrentSchoolHourSlot(new Date()), []);

  const allSessionsForLaporanDate = useMemo(
    () =>
      buildSubjectJournalDetailedReports({
        journals: state.jurnalMengajar,
        details: state.absensiMapelDetails,
        dailyAttendances: state.dailyAttendances,
        students: state.students || [],
        classes: state.classes || [],
        tanggal: laporanTanggal,
        ownerGuruId: currentUser?.id,
        ownerGuruName: currentUser?.nama,
        includeAllTeachers: isGlobalSubjectSupervisor,
      }),
    [
      state.jurnalMengajar,
      state.absensiMapelDetails,
      state.dailyAttendances,
      state.students,
      state.classes,
      laporanTanggal,
      currentUser,
      isGlobalSubjectSupervisor,
    ]
  );

  const availableJamKeOnDate = useMemo(() => {
    const set = new Set<string>();
    allSessionsForLaporanDate.forEach((s) => {
      if (s.jamKe) set.add(s.jamKe);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
  }, [allSessionsForLaporanDate]);

  const laporanSessions = useMemo(() => {
    const base = buildSubjectJournalDetailedReports({
      journals: state.jurnalMengajar,
      details: state.absensiMapelDetails,
      dailyAttendances: state.dailyAttendances,
      students: state.students || [],
      classes: state.classes || [],
      tanggal: laporanTanggal,
      jamKeFilter: laporanJamKeFilter,
      kelasFilter: laporanKelasFilter,
      mapelFilter: laporanMapelFilter,
      ownerGuruId: currentUser?.id,
      ownerGuruName: currentUser?.nama,
      includeAllTeachers: isGlobalSubjectSupervisor,
    });
    return laporanOnlyAbsent ? base.filter((s) => s.tidakHadirCount > 0) : base;
  }, [
    state.jurnalMengajar,
    state.absensiMapelDetails,
    state.dailyAttendances,
    state.students,
    state.classes,
    laporanTanggal,
    laporanJamKeFilter,
    laporanKelasFilter,
    laporanMapelFilter,
    laporanOnlyAbsent,
    currentUser,
    isGlobalSubjectSupervisor,
  ]);

  const laporanSummary = useMemo(() => {
    let totalHadir = 0;
    let totalTidakHadir = 0;
    laporanSessions.forEach((s) => {
      totalHadir += s.hadirCount;
      totalTidakHadir += s.tidakHadirCount;
    });
    return {
      totalSesi: laporanSessions.length,
      totalHadir,
      totalTidakHadir,
    };
  }, [laporanSessions]);

  // Quick lookup for absent students in Riwayat rows
  const journalAbsentDetailsMap = useMemo(() => {
    const map = new Map<string, Array<{ nama: string; reason: string }>>();
    const dailyCache = new Map<string, ReturnType<typeof findDailyAttendanceDoc>>();
    (state.absensiMapelDetails || []).forEach((d) => {
      if (d.status === 'H' || d.status === 'T') return;
      const key = `${d.tanggal}__${cleanCanonicalClass(d.kelasName)}`;
      if (!dailyCache.has(key)) {
        dailyCache.set(
          key,
          findDailyAttendanceDoc(state.dailyAttendances, d.tanggal, d.kelasName, state.classes || [])
        );
      }
      const dailyDoc = dailyCache.get(key);
      const cross = getDailyCrossCheckForStudent(dailyDoc, d.siswaId);
      const reason =
        d.keterangan?.trim() ||
        (cross && cross.status !== 'H'
          ? `${cross.label}${cross.keterangan ? ` (${cross.keterangan})` : ''}`
          : 'Tanpa Keterangan');
      const arr = map.get(d.jurnalId) || [];
      arr.push({ nama: d.siswaNama, reason });
      map.set(d.jurnalId, arr);
    });
    return map;
  }, [state.absensiMapelDetails, state.dailyAttendances, state.classes]);

  const handleExportLaporanMapelExcel = () => {
    if (laporanSessions.length === 0) {
      showToast('Tidak Ada Data', 'Belum ada sesi jurnal mengajar pada tanggal dan filter ini.', 'warning');
      return;
    }
    const rows = laporanSessions.map((s, idx) => ({
      No: idx + 1,
      Tanggal: s.tanggal,
      Jam_Ke: s.jamKe,
      Kelas: s.kelasName,
      Mata_Pelajaran: s.mapelName,
      Guru_Pengampu: s.guruName,
      Materi_Pokok: s.materiPokok,
      Jumlah_Siswa: s.totalSiswa,
      Jumlah_Hadir: s.hadirCount,
      Jumlah_Tidak_Hadir: s.tidakHadirCount,
      Siswa_Tidak_Hadir_Dan_Alasan:
        s.absentStudents.length > 0
          ? s.absentStudents
              .map((ab, i) => `${i + 1}. ${ab.nama} [${ab.statusLabel}: ${ab.resolvedReason}]`)
              .join('; ')
          : 'Nihil (Semua Hadir)',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 5 },
      { wch: 12 },
      { wch: 10 },
      { wch: 10 },
      { wch: 24 },
      { wch: 24 },
      { wch: 36 },
      { wch: 12 },
      { wch: 12 },
      { wch: 16 },
      { wch: 52 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Laporan Jurnal Mapel');
    const fileName = `Laporan_Absensi_Mapel_${laporanTanggal}_${laporanJamKeFilter === 'ALL' ? 'SemuaJam' : `Jam${laporanJamKeFilter}`}.xlsx`;
    XLSX.writeFile(wb, fileName);
    showToast('Ekspor Berhasil', `File ${fileName} berhasil diunduh.`, 'success');
  };

  const handleExportRekapMapelExcel = () => {
    if (!rekapSubject || !rekapKelasName) return;
    const rows = semesterRecap.rows.map((r, idx) => ({
      No: idx + 1,
      NISN: r.student.nisn || '-',
      Nama_Siswa: r.student.nama,
      Kelas: r.student.kelas,
      Total_Pertemuan: r.totalPertemuan,
      Ada_Ceklis: r.ada,
      Tidak_Ada_Silang: r.tidakAda,
      Persentase_Kehadiran: `${r.persentase}%`,
      Status:
        r.statusKategori === 'baik'
          ? 'Baik (>=85%)'
          : r.statusKategori === 'peringatan'
          ? 'Perlu Perhatian (75-84%)'
          : 'Kritis (<75%)',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Rekap Mapel Semester');
    XLSX.writeFile(
      wb,
      `Rekap_Kehadiran_${rekapSubject.nama.replace(/\s+/g, '_')}_${rekapKelasName}_${rekapSemester}.xlsx`
    );
    showToast('Ekspor Rekap Berhasil', 'Rekapitulasi kehadiran semester per mapel berhasil diunduh.', 'success');
  };

  return (
    <div className="space-y-5 min-w-0">
      {/* Sub-Navigation Tabs */}
      <div className="bg-white rounded-2xl border border-slate-200 p-2 flex flex-col lg:flex-row lg:items-center justify-between gap-2 shadow-xs">
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 w-full lg:w-auto">
          <button
            type="button"
            onClick={() => handleSwitchSubTab('input')}
            className={`px-3 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center sm:justify-start gap-1.5 transition-colors cursor-pointer ${
              subTab === 'input'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ClipboardList className="w-4 h-4 shrink-0" />
            <span className="truncate">Input Absensi &amp; Jurnal</span>
          </button>
          <button
            type="button"
            onClick={() => handleSwitchSubTab('laporan')}
            className={`px-3 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center sm:justify-start gap-1.5 transition-colors cursor-pointer ${
              subTab === 'laporan'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <FileText className="w-4 h-4 shrink-0" />
            <span className="truncate">Laporan Mapel &amp; Jam Ini</span>
            {allSessionsForLaporanDate.length > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums shrink-0 ${
                  subTab === 'laporan' ? 'bg-indigo-500 text-white' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                }`}
              >
                {allSessionsForLaporanDate.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleSwitchSubTab('riwayat')}
            className={`px-3 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center sm:justify-start gap-1.5 transition-colors cursor-pointer ${
              subTab === 'riwayat'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <History className="w-4 h-4 shrink-0" />
            <span className="truncate">Riwayat Jurnal</span>
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums shrink-0 ${
                subTab === 'riwayat' ? 'bg-indigo-500 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {filteredJournals.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => handleSwitchSubTab('rekap')}
            className={`px-3 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center sm:justify-start gap-1.5 transition-colors cursor-pointer ${
              subTab === 'rekap'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <BarChart3 className="w-4 h-4 shrink-0" />
            <span className="truncate">Rekap 1 Semester</span>
          </button>
        </div>

        <button
          type="button"
          onClick={openScheduleModal}
          className="w-full lg:w-auto px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
        >
          <Calendar className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
          <span>Kelola Jadwal ({mySchedules.length})</span>
        </button>
      </div>

      {/* ==================================================================== */}
      {/* SUB-TAB 1: INPUT ABSENSI & JURNAL MENGAJAR */}
      {/* ==================================================================== */}
      {subTab === 'input' && (
        <form onSubmit={handleSaveSession} className="space-y-5 pb-20 sm:pb-6">
          {/* Quick-Pick Today's Schedule */}
          {todaySchedules.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                  <Clock className="w-4 h-4 text-indigo-600" />
                  <span>Pilih Cepat Jadwal Hari {dayName} ({tanggal})</span>
                </div>
                <span className="text-[11px] text-slate-500">Klik kartu jadwal untuk isi otomatis</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {todaySchedules.map((sched) => {
                  const isActive =
                    activeSubject &&
                    (sched.mapelId === activeSubject.id || sched.mapelName === activeSubject.nama) &&
                    isClassMatch(sched.kelasName, selectedKelasName) &&
                    sched.jamKe === jamKe;
                  return (
                    <button
                      key={sched.id}
                      type="button"
                      onClick={() => handleSelectQuickSchedule(sched)}
                      className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                          : 'bg-slate-50 hover:bg-indigo-50 text-slate-800 border-slate-200'
                      }`}
                    >
                      <div className="text-[11px] font-bold">
                        Jam {sched.jamKe} &middot; {sched.kelasName}
                      </div>
                      <div className={`text-[10.5px] ${isActive ? 'text-indigo-100' : 'text-slate-500'}`}>
                        {sched.mapelName}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Anti-Duplication Edit Mode Notice */}
          {existingJurnal && (
            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <Edit3 className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
                <div className="text-xs text-amber-950">
                  <p className="font-bold">
                    Mode Edit Aktif — Jurnal &amp; Absensi Sesi Ini Sudah Pernah Disimpan
                  </p>
                  <p className="text-[11px] text-amber-800 mt-0.5">
                    Terakhir diperbarui oleh {existingJurnal.updatedBy || existingJurnal.guruName} &middot;{' '}
                    {new Date(existingJurnal.updatedAt).toLocaleString('id-ID')}
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-amber-200/80 text-amber-950 text-[11px] font-bold shrink-0">
                Pertemuan ke-{existingJurnal.pertemuanKe}
              </span>
            </div>
          )}

          {/* Session Metadata & Teaching Journal Card */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Identitas Sesi &amp; Jurnal Mengajar</h3>
                <p className="text-[11px] text-slate-500">
                  Hari {dayName} &middot; Pengampu: {currentUser?.nama || 'Guru'}
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-bold tabular-nums">
                Pertemuan #{pertemuanKe}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Tahun Ajaran</label>
                <input
                  type="text"
                  value={tahunAjaran}
                  onChange={(e) => setTahunAjaran(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Semester</label>
                <select
                  value={semester}
                  onChange={(e) => setSemester(e.target.value as 'Ganjil' | 'Genap')}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                >
                  <option value="Ganjil">Ganjil</option>
                  <option value="Genap">Genap</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Tanggal</label>
                <input
                  type="date"
                  value={tanggal}
                  onChange={(e) => setTanggal(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Mata Pelajaran</label>
                <select
                  value={activeSubject?.id || ''}
                  onChange={(e) => setSelectedMapelId(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                >
                  {accessibleSubjects.length === 0 && <option value="">Belum ada mapel</option>}
                  {accessibleSubjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.nama}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Kelas</label>
                <select
                  value={selectedKelasName}
                  onChange={(e) => setSelectedKelasName(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                >
                  {accessibleClasses.map((c) => (
                    <option key={c.id} value={c.nama}>
                      {c.nama}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Jam Ke-</label>
                <div className="flex gap-1.5">
                  <select
                    value={JAM_KE_PRESETS.includes(jamKe) ? jamKe : '__custom__'}
                    onChange={(e) => {
                      if (e.target.value !== '__custom__') setJamKe(e.target.value);
                    }}
                    className="w-1/2 px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  >
                    {JAM_KE_PRESETS.map((p) => (
                      <option key={p} value={p}>
                        Jam {p}
                      </option>
                    ))}
                    <option value="__custom__">Kustom</option>
                  </select>
                  <input
                    type="text"
                    value={jamKe}
                    onChange={(e) => setJamKe(e.target.value)}
                    placeholder="cth: 1-2"
                    className="w-1/2 px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Pertemuan Ke-</label>
                <input
                  type="number"
                  min={1}
                  value={pertemuanKe}
                  onChange={(e) => setPertemuanKe(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold tabular-nums focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Status Validasi Kehadiran Guru
                </label>
                <select
                  value={statusValidasiGuru}
                  onChange={(e) => setStatusValidasiGuru(e.target.value as TeacherPresenceValidationStatus)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                >
                  <option value="Hadir Mengajar">Hadir Mengajar</option>
                  <option value="Penugasan/Izin">Penugasan / Izin</option>
                  <option value="Tervalidasi">Tervalidasi (Kepsek/Kurikulum)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="min-w-0">
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Materi Pokok / Kompetensi Dasar <span className="text-rose-600">*</span>
                </label>
                <AutoResizeTextarea
                  minRows={2}
                  required
                  value={materiPokok}
                  onChange={(e) => setMateriPokok(e.target.value)}
                  placeholder="Tuliskan materi pokok / KD / kegiatan pembelajaran yang dilaksanakan..."
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Catatan Kejadian Khusus (Opsional)
                </label>
                <AutoResizeTextarea
                  minRows={2}
                  value={catatanKhusus}
                  onChange={(e) => setCatatanKhusus(e.target.value)}
                  placeholder="Catatan dinamika kelas, keterlambatan, atau tindak lanjut..."
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                />
              </div>
            </div>
          </div>

          {/* Smart Cross-Check Banner from Daily Attendance */}
          {sameDayDailyDoc && (
            <div className="bg-sky-50 border border-sky-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <Info className="w-4 h-4 text-sky-700 mt-0.5 shrink-0" />
                <div className="text-xs text-sky-950 min-w-0 flex-1">
                  <p className="font-bold break-words [overflow-wrap:anywhere]">
                    Cross-Check Absensi Harian Kelas {selectedKelasName} ({tanggal})
                  </p>
                  <p className="text-[11px] text-sky-800 mt-0.5 break-words [overflow-wrap:anywhere]">
                    {dailyNonPresentAlerts.length > 0
                      ? `Tercatat ${dailyNonPresentAlerts.length} siswa tidak hadir penuh/terlambat oleh ${sameDayDailyDoc.recordedBy}. Badge informasi tampil di baris siswa terkait.`
                      : `Seluruh siswa tercatat Hadir (H) pada Absensi Harian hari ini oleh ${sameDayDailyDoc.recordedBy}.`}
                  </p>
                </div>
              </div>
              {dailyNonPresentAlerts.length > 0 && (
                <button
                  type="button"
                  onClick={handleSyncFromDailyAttendance}
                  className="px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold text-center cursor-pointer"
                >
                  Terapkan Ketidakhadiran Harian (✗)
                </button>
              )}
            </div>
          )}

          {/* Student Attendance Roster Card */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <Users className="w-4 h-4 text-indigo-600 shrink-0" />
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-bold text-slate-900 break-words [overflow-wrap:anywhere]">
                    Daftar Hadir Mapel &middot; {selectedKelasName || '-'} ({classStudents.length} Siswa)
                  </h3>
                  <p className="text-[11px] text-slate-500 break-words [overflow-wrap:anywhere]">
                    Ceklis (✓) = siswa ada di mapel &middot; Silang (✗) = tidak ada di mapel (bolos atau lainnya)
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <div className="relative flex-1 min-w-0 sm:w-56">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="Cari nama / NISN siswa..."
                    className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSetAllHadir}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer min-h-[40px]"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Tandai Semua Ada (✓)</span>
                </button>
              </div>
            </div>

            {filteredStudents.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Tidak ada data siswa yang cocok pada kelas {selectedKelasName}.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredStudents.map((st, idx) => {
                  const curEntry = attendanceMap[st.id] || { status: 'H' as AttendanceStatusCode, keterangan: '' };
                  const presentInClass = isSubjectPresent(curEntry.status);
                  const crossCheck = getDailyCrossCheckForStudent(sameDayDailyDoc, st.id);
                  return (
                    <div
                      key={st.id}
                      className="p-3 sm:px-4 sm:py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <span className="w-7 h-7 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold tabular-nums flex items-center justify-center shrink-0">
                          {st.noUrut || idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="text-xs font-bold text-slate-900 break-words [overflow-wrap:anywhere]">{st.nama}</span>
                            {crossCheck && crossCheck.status !== 'H' && (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold break-words [overflow-wrap:anywhere] ${
                                  ATTENDANCE_STATUS[crossCheck.status].badge
                                }`}
                              >
                                Info Harian: {crossCheck.label}
                                {crossCheck.keterangan ? ` · ${crossCheck.keterangan}` : ''}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                            NISN: {st.nisn || '-'} &middot; {st.jenisKelamin === 'P' ? 'Perempuan' : 'Laki-laki'}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label={`Kehadiran mapel ${st.nama}`}>
                          <button
                            type="button"
                            onClick={() =>
                              setAttendanceMap((prev) => ({
                                ...prev,
                                [st.id]: { status: 'H', keterangan: prev[st.id]?.keterangan || '' },
                              }))
                            }
                            aria-pressed={presentInClass}
                            title="Ceklis: Siswa ada di mata pelajaran ini"
                            className={`min-h-[44px] sm:min-h-[38px] px-3.5 rounded-xl text-xs font-extrabold border inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all cursor-pointer ${
                              presentInClass
                                ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300'
                            }`}
                          >
                            <Check className="w-4 h-4 stroke-[2.75]" />
                            <span>Ada</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setAttendanceMap((prev) => ({
                                ...prev,
                                [st.id]: { status: 'A', keterangan: prev[st.id]?.keterangan || '' },
                              }))
                            }
                            aria-pressed={!presentInClass}
                            title="Silang: Siswa tidak ada di mata pelajaran ini (bolos atau lainnya)"
                            className={`min-h-[44px] sm:min-h-[38px] px-3.5 rounded-xl text-xs font-extrabold border inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all cursor-pointer ${
                              !presentInClass
                                ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300'
                            }`}
                          >
                            <X className="w-4 h-4 stroke-[2.75]" />
                            <span>Tidak Ada</span>
                          </button>
                        </div>
                        <input
                          type="text"
                          value={curEntry.keterangan}
                          onChange={(e) =>
                            setAttendanceMap((prev) => ({
                              ...prev,
                              [st.id]: { status: normalizeSubjectStatus(curEntry.status), keterangan: e.target.value },
                            }))
                          }
                          placeholder="Catatan (bolos/izin/dll)..."
                          className="w-full sm:w-44 px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-[11px] focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Sticky Summary & Save Bar */}
          <div className="sticky bottom-3 z-20 bg-slate-900 text-white rounded-2xl p-3.5 sm:px-5 shadow-lg border border-slate-700 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
              <span className="font-bold text-slate-200">Total: {sessionStats.total}</span>
              <span className="inline-flex items-center gap-1 text-emerald-300 font-bold">
                <Check className="w-3.5 h-3.5 stroke-[2.75]" />
                Ada: {sessionStats.ada}
              </span>
              <span className="inline-flex items-center gap-1 text-rose-300 font-bold">
                <X className="w-3.5 h-3.5 stroke-[2.75]" />
                Tidak Ada: {sessionStats.tidakAda}
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-white font-bold">
                {sessionStats.pct}%
              </span>
            </div>

            <button
              type="submit"
              disabled={isSaving || classStudents.length === 0}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-xs font-extrabold flex items-center justify-center gap-2 text-center shrink-0 cursor-pointer min-h-[44px]"
            >
              <Save className="w-4 h-4 shrink-0" />
              <span>
                {isSaving
                  ? 'Menyimpan...'
                  : existingJurnal
                  ? 'Perbarui Jurnal & Absensi Mapel'
                  : 'Simpan Jurnal & Absensi Mapel'}
              </span>
            </button>
          </div>
        </form>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 2: RIWAYAT JURNAL MENGAJAR */}
      {/* ==================================================================== */}
      {subTab === 'riwayat' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">Riwayat Jurnal Mengajar</h3>
              <button
                type="button"
                onClick={handleExportRiwayatExcel}
                disabled={filteredJournals.length === 0}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Ekspor Excel</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <select
                value={riwayatKelasFilter}
                onChange={(e) => setRiwayatKelasFilter(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold"
              >
                <option value="ALL">Semua Kelas</option>
                {(state.classes || [])
                  .slice()
                  .sort((a, b) => a.nama.localeCompare(b.nama, 'id', { numeric: true }))
                  .map((c) => (
                    <option key={c.id} value={c.nama}>
                      {c.nama}
                    </option>
                  ))}
              </select>

              <select
                value={riwayatMapelFilter}
                onChange={(e) => setRiwayatMapelFilter(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold"
              >
                <option value="ALL">Semua Mata Pelajaran</option>
                {accessibleSubjects.map((s) => (
                  <option key={s.id} value={s.nama}>
                    {s.nama}
                  </option>
                ))}
              </select>

              <input
                type="date"
                value={riwayatTanggalFilter}
                onChange={(e) => setRiwayatTanggalFilter(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold"
              />

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={riwayatSearch}
                  onChange={(e) => setRiwayatSearch(e.target.value)}
                  placeholder="Cari materi / guru..."
                  className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                />
              </div>
            </div>
          </div>

          {filteredJournals.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-500">
              Belum ada riwayat jurnal mengajar yang sesuai filter.
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase">
                    <th className="py-3 px-4">Tanggal &amp; Jam</th>
                    <th className="py-3 px-4">Mapel &amp; Kelas</th>
                    <th className="py-3 px-4">Materi Pokok / Catatan</th>
                    <th className="py-3 px-4">Kehadiran</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredJournals.map((j) => {
                    const absentList = journalAbsentDetailsMap.get(j.id) || [];
                    return (
                      <tr key={j.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 whitespace-nowrap tabular-nums">
                          <div className="font-bold text-slate-900">
                            {j.tanggal} ({j.hari})
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Jam {j.jamKe} &middot; Pert. #{j.pertemuanKe}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">{j.mapelName}</div>
                          <div className="text-[11px] text-slate-500">
                            {j.kelasName} &middot; {j.guruName}
                          </div>
                        </td>
                        <td className="py-3 px-4 max-w-md">
                          <div className="font-medium text-slate-800 line-clamp-2">{j.materiPokok}</div>
                          {j.catatanKhusus && (
                            <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">
                              Catatan: {j.catatanKhusus}
                            </div>
                          )}
                          {absentList.length > 0 && (
                            <div className="mt-1.5 p-2 rounded-lg bg-rose-50/70 border border-rose-200 text-[10.5px] text-rose-900 space-y-0.5">
                              <span className="font-bold block">Tidak Hadir ({absentList.length}):</span>
                              {absentList.map((ab, aIdx) => (
                                <span key={aIdx} className="block text-rose-800">
                                  &bull; <strong>{ab.nama}</strong> ({ab.reason})
                                </span>
                              ))}
                            </div>
                          )}
                          <span className="inline-block mt-1 text-[10px] font-bold text-indigo-700">
                            {j.statusValidasiGuru}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap tabular-nums">
                          <div className="flex items-center gap-2 text-[11px] font-bold">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <Check className="w-3 h-3 stroke-[2.75]" />
                              {(j.jumlahHadir ?? 0) + (j.jumlahTerlambat ?? 0)}
                            </span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200">
                              <X className="w-3 h-3 stroke-[2.75]" />
                              {(j.jumlahAlpha ?? 0) + (j.jumlahSakit ?? 0) + (j.jumlahIzin ?? 0)}
                            </span>
                          </div>
                        </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenJournalInEditMode(j)}
                            className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-[11px] cursor-pointer"
                          >
                            Buka / Edit
                          </button>
                          {(capabilities.isAdminOrOperator || j.guruId === currentUser?.id) && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(j.id)}
                              className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer"
                              title="Hapus Jurnal"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 4: LAPORAN ABSENSI MAPEL & JURNAL JAM INI / HARI INI        */}
      {/* ==================================================================== */}
      {subTab === 'laporan' && (
        <div className="space-y-4">
          {/* Header & Filter Panel */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-black text-slate-900 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span>Laporan Absensi Mapel &amp; Jurnal Mengajar (Jam Ini &amp; Hari Ini)</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {isGlobalSubjectSupervisor
                    ? 'Rekap seluruh laporan kehadiran per jam pelajaran, materi pokok, dan daftar siswa tidak hadir beserta alasan di semua mapel.'
                    : `Rekap khusus sesi mengajar Anda (${currentUser?.nama || 'Guru Mapel'}): materi pokok, jumlah hadir, serta nama & alasan siswa yang tidak hadir.`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportLaporanMapelExcel}
                  disabled={laporanSessions.length === 0}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer flex-1 sm:flex-initial justify-center"
                >
                  <FileSpreadsheet className="w-4 h-4 shrink-0" />
                  <span>Ekspor Excel (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer flex-1 sm:flex-initial justify-center"
                >
                  <Printer className="w-4 h-4 shrink-0" />
                  <span>Cetak Laporan</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[10.5px] font-bold text-slate-600 mb-1">Tanggal</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={laporanTanggal}
                    onChange={(e) => setLaporanTanggal(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold"
                  />
                  <button
                    type="button"
                    onClick={() => setLaporanTanggal(todayISO)}
                    className="px-2.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold border border-indigo-200 shrink-0 cursor-pointer"
                  >
                    Hari Ini
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[10.5px] font-bold text-slate-600 mb-1">Jam Pelajaran</label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={laporanJamKeFilter}
                    onChange={(e) => setLaporanJamKeFilter(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold"
                  >
                    <option value="ALL">Semua Jam ({allSessionsForLaporanDate.length} Sesi)</option>
                    {availableJamKeOnDate.map((jk) => (
                      <option key={jk} value={jk}>
                        Jam Ke-{jk}
                      </option>
                    ))}
                    {JAM_KE_PRESETS.filter((p) => !availableJamKeOnDate.includes(p)).map((p) => (
                      <option key={p} value={p}>
                        Jam Ke-{p}
                      </option>
                    ))}
                  </select>
                  {detectedCurrentHour && (
                    <button
                      type="button"
                      onClick={() => {
                        setLaporanTanggal(todayISO);
                        setLaporanJamKeFilter(String(detectedCurrentHour));
                      }}
                      className="px-2.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-[11px] font-bold shrink-0 cursor-pointer"
                      title={`Filter Jam Pelajaran Saat Ini (Jam Ke-${detectedCurrentHour})`}
                    >
                      Jam Ini ({detectedCurrentHour})
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-[10.5px] font-bold text-slate-600 mb-1">Kelas / Rombel</label>
                <select
                  value={laporanKelasFilter}
                  onChange={(e) => setLaporanKelasFilter(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold"
                >
                  <option value="ALL">Semua Kelas</option>
                  {(state.classes || [])
                    .slice()
                    .sort((a, b) => a.nama.localeCompare(b.nama, 'id', { numeric: true }))
                    .map((c) => (
                      <option key={c.id} value={c.nama}>
                        {c.nama}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-[10.5px] font-bold text-slate-600 mb-1">Mata Pelajaran</label>
                <select
                  value={laporanMapelFilter}
                  onChange={(e) => setLaporanMapelFilter(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold"
                >
                  <option value="ALL">Semua Mapel</option>
                  {accessibleSubjects.map((s) => (
                    <option key={s.id} value={s.nama}>
                      {s.nama}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setLaporanJamKeFilter('ALL')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer border ${
                    laporanJamKeFilter === 'ALL'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Semua Jam
                </button>
                {availableJamKeOnDate.map((jk) => (
                  <button
                    key={jk}
                    type="button"
                    onClick={() => setLaporanJamKeFilter(jk)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer border ${
                      laporanJamKeFilter === jk
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100'
                    }`}
                  >
                    Jam {jk}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={laporanOnlyAbsent}
                  onChange={(e) => setLaporanOnlyAbsent(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Hanya sesi dengan siswa tidak hadir</span>
              </label>
            </div>
          </div>

          {/* KPI Summary */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <p className="text-[11px] font-bold text-slate-500 uppercase">Sesi Tercatat</p>
              <p className="text-2xl font-black text-slate-900 tabular-nums mt-1">{laporanSummary.totalSesi}</p>
              <p className="text-[10.5px] text-slate-500 mt-0.5">
                {laporanTanggal} ({getIndonesianDayName(laporanTanggal)})
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <p className="text-[11px] font-bold text-slate-500 uppercase">Filter Jam Aktif</p>
              <p className="text-2xl font-black text-indigo-700 tabular-nums mt-1">
                {laporanJamKeFilter === 'ALL' ? 'Semua' : `Jam ${laporanJamKeFilter}`}
              </p>
              <p className="text-[10.5px] text-slate-500 mt-0.5">
                {detectedCurrentHour ? `Jam sekolah sekarang: Ke-${detectedCurrentHour}` : 'Di luar jam KBM reguler'}
              </p>
            </div>
            <div className="bg-emerald-50/60 rounded-2xl border border-emerald-200 p-4 shadow-xs">
              <p className="text-[11px] font-bold text-emerald-800 uppercase">Total Hadir di Sesi</p>
              <p className="text-2xl font-black text-emerald-900 tabular-nums mt-1">{laporanSummary.totalHadir}</p>
              <p className="text-[10.5px] text-emerald-700 mt-0.5">Akumulasi kehadiran siswa</p>
            </div>
            <div className="bg-rose-50/60 rounded-2xl border border-rose-200 p-4 shadow-xs">
              <p className="text-[11px] font-bold text-rose-800 uppercase">Total Tidak Hadir</p>
              <p className="text-2xl font-black text-rose-900 tabular-nums mt-1">{laporanSummary.totalTidakHadir}</p>
              <p className="text-[10.5px] text-rose-700 mt-0.5">Beserta nama &amp; alasan di bawah</p>
            </div>
          </div>

          {/* Session Detailed Cards */}
          {laporanSessions.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
              <Clock className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-slate-800">
                Belum Ada Laporan Jurnal &amp; Absensi Mapel untuk Filter Ini
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Pastikan tanggal ({laporanTanggal}) dan jam pelajaran sudah diinput di tab &ldquo;Input Absensi &amp; Jurnal&rdquo;.
              </p>
            </div>
          ) : (
            <div className="space-y-3.5">
              {laporanSessions.map((sess) => (
                <div
                  key={sess.jurnalId}
                  className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden"
                >
                  <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-3 bg-slate-50/60">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-2.5 py-0.5 rounded-lg bg-indigo-600 text-white text-[11px] font-black tabular-nums">
                          Jam Ke-{sess.jamKe}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-lg bg-slate-900 text-white text-[11px] font-bold">
                          {sess.kelasName}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-bold">
                          Pertemuan #{sess.pertemuanKe}
                        </span>
                        <span className="text-[11px] text-slate-500 font-semibold">
                          &middot; {sess.tanggal} ({sess.hari})
                        </span>
                      </div>
                      <h4 className="text-sm sm:text-base font-black text-slate-900">
                        {sess.mapelName}
                      </h4>
                      <p className="text-xs text-slate-600">
                        Guru Pengampu: <strong className="text-slate-900">{sess.guruName}</strong> &middot;{' '}
                        <span className="text-indigo-700 font-semibold">{sess.statusValidasiGuru}</span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0 tabular-nums">
                      <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-center flex-1 sm:flex-initial min-w-0 sm:min-w-[82px]">
                        <span className="text-[10px] font-bold text-emerald-700 uppercase block">Hadir</span>
                        <span className="text-lg font-black text-emerald-900">{sess.hadirCount}</span>
                      </div>
                      <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-center flex-1 sm:flex-initial min-w-0 sm:min-w-[88px]">
                        <span className="text-[10px] font-bold text-rose-700 uppercase block">Tidak Hadir</span>
                        <span className="text-lg font-black text-rose-900">{sess.tidakHadirCount}</span>
                      </div>
                      <div className="px-3 py-2 rounded-xl bg-slate-100 border border-slate-200 text-center flex-1 sm:flex-initial min-w-0 sm:min-w-[76px]">
                        <span className="text-[10px] font-bold text-slate-600 uppercase block">Total</span>
                        <span className="text-lg font-black text-slate-900">{sess.totalSiswa}</span>
                      </div>
                    </div>
                  </div>

                  <div className="p-4 sm:p-5 space-y-3">
                    {/* Materi Pokok */}
                    <div className="p-3.5 rounded-xl bg-indigo-50/50 border border-indigo-100 min-w-0">
                      <span className="text-[10.5px] font-black uppercase tracking-wider text-indigo-800 flex items-center gap-1.5 mb-1">
                        <BookOpen className="w-3.5 h-3.5 shrink-0" />
                        <span>Materi Pokok / Kegiatan Pembelajaran</span>
                      </span>
                      <p className="text-xs sm:text-sm font-bold text-slate-900 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                        {sess.materiPokok}
                      </p>
                      {sess.catatanKhusus && (
                        <p className="text-[11px] text-slate-600 mt-1 italic whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                          Catatan Guru: {sess.catatanKhusus}
                        </p>
                      )}
                    </div>

                    {/* Daftar Nama Siswa Tidak Hadir & Alasan */}
                    <div>
                      <h5 className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5 mb-2">
                        <UserX className="w-4 h-4 text-rose-600" />
                        <span>Daftar Siswa Tidak Hadir &amp; Keterangan ({sess.absentStudents.length} Siswa)</span>
                      </h5>

                      {sess.absentStudents.length === 0 ? (
                        <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>Nihil Ketidakhadiran — Seluruh {sess.totalSiswa} siswa mengikuti pembelajaran di jam ini.</span>
                        </div>
                      ) : (
                        <div className="overflow-x-auto rounded-xl border border-slate-200">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold text-slate-600 uppercase">
                                <th className="py-2 px-3 w-10 text-center">No</th>
                                <th className="py-2 px-3">Nama Siswa</th>
                                <th className="py-2 px-3 w-28">Status</th>
                                <th className="py-2 px-3">Alasan / Keterangan</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {sess.absentStudents.map((ab, abIdx) => (
                                <tr key={ab.studentId} className="hover:bg-rose-50/20">
                                  <td className="py-2 px-3 text-center font-bold text-slate-400 tabular-nums">
                                    {abIdx + 1}
                                  </td>
                                  <td className="py-2 px-3 min-w-0">
                                    <span className="font-bold text-slate-900 block break-words [overflow-wrap:anywhere]">{ab.nama}</span>
                                    <span className="text-[10px] text-slate-500 font-mono">NISN: {ab.nisn}</span>
                                  </td>
                                  <td className="py-2 px-3">
                                    <span
                                      className={`inline-flex px-2 py-0.5 rounded-md border text-[10.5px] font-bold ${
                                        ATTENDANCE_STATUS[ab.status]?.badge || 'bg-rose-100 text-rose-800 border-rose-200'
                                      }`}
                                    >
                                      {ab.statusLabel} ({ab.status})
                                    </span>
                                  </td>
                                  <td className="py-2 px-3 text-slate-700 font-medium break-words [overflow-wrap:anywhere]">
                                    {ab.resolvedReason}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 3: REKAPITULASI 1 SEMESTER PER MATA PELAJARAN */}
      {/* ==================================================================== */}
      {subTab === 'rekap' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Rekapitulasi Kehadiran 1 Semester Per Mata Pelajaran
                </h3>
                <p className="text-[11px] text-slate-500">
                  Formula persentase: Total Ada (✓) / Total Pertemuan &times; 100%
                </p>
              </div>
              <button
                type="button"
                onClick={handleExportRekapMapelExcel}
                disabled={semesterRecap.rows.length === 0}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Ekspor Rekap Semester (.xlsx)</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <input
                type="text"
                value={rekapTahunAjaran}
                onChange={(e) => setRekapTahunAjaran(e.target.value)}
                placeholder="Tahun Ajaran"
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold"
              />
              <select
                value={rekapSemester}
                onChange={(e) => setRekapSemester(e.target.value as 'Ganjil' | 'Genap')}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold"
              >
                <option value="Ganjil">Semester Ganjil</option>
                <option value="Genap">Semester Genap</option>
              </select>
              <select
                value={rekapSubject?.id || ''}
                onChange={(e) => setRekapMapelId(e.target.value)}
                className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold"
              >
                {accessibleSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nama}
                  </option>
                ))}
              </select>
              <select
                value={rekapKelasName}
                onChange={(e) => setRekapKelasName(e.target.value)}
                className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold"
              >
                {rekapClasses.map((c) => (
                  <option key={c.id} value={c.nama}>
                    {c.nama}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* KPI Summary Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <p className="text-[11px] font-semibold text-slate-500">Total Pertemuan Tercatat</p>
              <p className="text-2xl font-extrabold text-slate-900 tabular-nums mt-1">
                {semesterRecap.totalPertemuan}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <p className="text-[11px] font-semibold text-slate-500">Total Siswa Kelas</p>
              <p className="text-2xl font-extrabold text-slate-900 tabular-nums mt-1">
                {semesterRecap.rows.length}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <p className="text-[11px] font-semibold text-slate-500">Rata-rata Kehadiran</p>
              <p className="text-2xl font-extrabold text-emerald-700 tabular-nums mt-1">
                {semesterRecap.rataRataKehadiran}%
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <p className="text-[11px] font-semibold text-slate-500">Peringatan (&lt;75%)</p>
              <p className="text-2xl font-extrabold text-rose-700 tabular-nums mt-1">
                {criticalStudentsCount}
              </p>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase">
                  <th className="py-3 px-4">No</th>
                  <th className="py-3 px-4">Nama Siswa</th>
                  <th className="py-3 px-4 text-center">Pertemuan</th>
                  <th className="py-3 px-3 text-center text-emerald-700">Ada (✓)</th>
                  <th className="py-3 px-3 text-center text-rose-700">Tidak Ada (✗)</th>
                  <th className="py-3 px-4 text-right">% Kehadiran</th>
                  <th className="py-3 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {semesterRecap.rows.map((r, idx) => (
                  <tr key={r.student.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-semibold text-slate-500">{r.student.noUrut || idx + 1}</td>
                    <td className="py-2.5 px-4">
                      <div className="font-bold text-slate-900">{r.student.nama}</div>
                      <div className="text-[10.5px] text-slate-500">{r.student.nisn || '-'}</div>
                    </td>
                    <td className="py-2.5 px-4 text-center font-bold">{r.totalPertemuan}</td>
                    <td className="py-2.5 px-3 text-center font-bold text-emerald-700">{r.ada}</td>
                    <td className="py-2.5 px-3 text-center font-bold text-rose-700">{r.tidakAda}</td>
                    <td className="py-2.5 px-4 text-right font-extrabold">{r.persentase}%</td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-lg text-[10.5px] font-bold border ${
                          r.statusKategori === 'baik'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : r.statusKategori === 'peringatan'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-rose-50 text-rose-800 border-rose-200'
                        }`}
                      >
                        {r.statusKategori === 'baik'
                          ? 'Baik'
                          : r.statusKategori === 'peringatan'
                          ? 'Peringatan'
                          : 'Kritis (<75%)'}
                      </span>
                    </td>
                  </tr>
                ))}
                {semesterRecap.rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      Pilih Mata Pelajaran dan Kelas untuk melihat rekapitulasi semester.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* MODAL: KELOLA JADWAL MENGAJAR */}
      {/* ==================================================================== */}
      {isScheduleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-2xl w-full max-h-[85dvh] flex flex-col overflow-hidden">
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-indigo-400" />
                <h3 className="text-sm font-bold">Kelola Jadwal Mengajar (Quick-Pick)</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsScheduleModalOpen(false)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 flex-1 min-h-0 min-w-0 overflow-y-auto space-y-4">
              <form onSubmit={handleAddSchedule} className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-end bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div className="min-w-0">
                  <label className="block text-[10.5px] font-bold text-slate-700 mb-1">Hari</label>
                  <select
                    value={schedHari}
                    onChange={(e) => setSchedHari(e.target.value as HariMengajar)}
                    className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold"
                  >
                    {HARI_OPTIONS.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2 min-w-0">
                  <label className="block text-[10.5px] font-bold text-slate-700 mb-1">Mata Pelajaran</label>
                  <select
                    value={schedMapelId}
                    onChange={(e) => setSchedMapelId(e.target.value)}
                    className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold"
                  >
                    {accessibleSubjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.nama}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-w-0">
                  <label className="block text-[10.5px] font-bold text-slate-700 mb-1">Kelas</label>
                  <select
                    value={schedKelasId}
                    onChange={(e) => setSchedKelasId(e.target.value)}
                    className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold"
                  >
                    {(state.classes || []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nama}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-1.5 min-w-0">
                  <div className="flex-1 min-w-0">
                    <label className="block text-[10.5px] font-bold text-slate-700 mb-1">Jam Ke</label>
                    <input
                      type="text"
                      value={schedJamKe}
                      onChange={(e) => setSchedJamKe(e.target.value)}
                      placeholder="1-2"
                      className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold self-end cursor-pointer"
                    title="Tambah Jadwal"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </form>

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {mySchedules.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Belum ada jadwal mengajar tersimpan. Tambahkan di atas untuk fitur Pilih Cepat harian.
                  </div>
                ) : (
                  mySchedules.map((item) => (
                    <div key={item.id} className="p-3 flex items-center justify-between gap-2 text-xs hover:bg-slate-50">
                      <div>
                        <span className="font-bold text-slate-900">
                          {item.hari} (Jam {item.jamKe})
                        </span>{' '}
                        &middot; <span className="font-semibold text-indigo-700">{item.kelasName}</span> &middot;{' '}
                        <span className="text-slate-700">{item.mapelName}</span>
                        <div className="text-[10.5px] text-slate-500">{item.guruName}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteJadwalMengajar(item.id)}
                        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Delete Journal Modal */}
      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-sm w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-bold text-slate-900">Hapus Jurnal Mengajar?</h4>
                <p className="text-xs text-slate-600 mt-1">
                  Jurnal mengajar dan seluruh data kehadiran siswa pada sesi ini akan dihapus permanen.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = confirmDeleteId;
                  setConfirmDeleteId(null);
                  await deleteJurnalMengajar(id);
                }}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
              >
                Ya, Hapus
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
