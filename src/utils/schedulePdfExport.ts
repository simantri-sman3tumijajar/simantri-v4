import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  DAY_LABELS,
  DAY_LIST,
  DayOfWeek,
  ScheduleConfig,
  ScheduleEntry,
  ScheduleSupportDuty,
  ScheduleTeacherCode,
  ScheduleTimeSlot,
  computeWorkloadSummary,
} from '../types/schedule';
import { ClassItem } from '../types';

function addOfficialHeader(doc: jsPDF, title: string, config: ScheduleConfig) {
  const w = doc.internal.pageSize.getWidth();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('PEMERINTAH PROVINSI LAMPUNG', w / 2, 12, { align: 'center' });
  doc.text('DINAS PENDIDIKAN DAN KEBUDAYAAN', w / 2, 17, { align: 'center' });
  doc.setFontSize(14);
  doc.text((config.schoolName || 'SMA NEGERI 3 TUMIJAJAR').toUpperCase(), w / 2, 23, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    `${title} — Tahun Ajaran ${config.academicYear} Semester ${config.semester} (Versi ${config.scheduleVersion})`,
    w / 2,
    29,
    { align: 'center' }
  );
  doc.setLineWidth(0.5);
  doc.line(12, 32, w - 12, 32);
  doc.setLineWidth(0.2);
  doc.line(12, 33, w - 12, 33);
}

function addSignatureBlock(doc: jsPDF, config: ScheduleConfig, startY: number) {
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  const y = startY > h - 38 ? 25 : startY;
  if (startY > h - 38) doc.addPage();
  const x = w - 82;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const effective = config.effectiveDate || new Date().toISOString().slice(0, 10);
  doc.text(`Tumijajar, ${effective}`, x, y);
  doc.text('Mengetahui,', x, y + 5);
  doc.text('Kepala Sekolah,', x, y + 10);
  doc.setFont('helvetica', 'bold');
  doc.text(config.principalName || '........................................', x, y + 26);
  doc.setFont('helvetica', 'normal');
  doc.text(`NIP. ${config.principalNip || '................................'}`, x, y + 31);
}

/**
 * Full Official Master Schedule PDF (F4/A4 Landscape)
 */
export function exportMasterSchedulePdf(params: {
  config: ScheduleConfig;
  timeSlots: ScheduleTimeSlot[];
  teacherCodes: ScheduleTeacherCode[];
  entries: ScheduleEntry[];
  duties: ScheduleSupportDuty[];
  classes: ClassItem[];
}) {
  const { config, timeSlots, teacherCodes, entries, duties, classes } = params;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const classNames = classes.map((c) => c.nama);

  const entryLookup = new Map<string, ScheduleEntry>();
  entries.forEach((e) => entryLookup.set(`${e.dayOfWeek}__${e.timeSlotId}__${e.classId}`, e));

  addOfficialHeader(doc, 'JADWAL PELAJARAN RESMI', config);

  let cursorY = 36;
  for (const day of DAY_LIST) {
    const daySlots = timeSlots
      .filter((s) => s.dayOfWeek === day)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    if (daySlots.length === 0) continue;

    if (cursorY > 155) {
      doc.addPage();
      cursorY = 14;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(`${DAY_LABELS[day].toUpperCase()}`, 12, cursorY + 4);

    const head = [['Jam', 'Pukul (WIB)', ...classNames]];
    const body = daySlots.map((slot) => {
      const jamLabel = slot.periodNumber !== null ? String(slot.periodNumber) : '-';
      const timeLabel = `${slot.startTime}–${slot.endTime}`;
      if (slot.slotType === 'KBM' || slot.slotType === 'PENDALAMAN') {
        const cells = classNames.map((cName) => {
          const cls = classes.find((c) => c.nama === cName);
          if (!cls) return '';
          const e = entryLookup.get(`${day}__${slot.id}__${cls.id}`);
          return e?.displayCode || '';
        });
        return [jamLabel, timeLabel, ...cells];
      }
      return [
        jamLabel,
        timeLabel,
        {
          content: slot.label,
          colSpan: Math.max(1, classNames.length),
          styles: { halign: 'center' as const, fontStyle: 'bold' as const, fillColor: [241, 245, 249] as [number, number, number] },
        },
      ];
    });

    autoTable(doc, {
      startY: cursorY + 6,
      head,
      body,
      theme: 'grid',
      margin: { left: 12, right: 12 },
      styles: { fontSize: 6.5, cellPadding: 1.2, halign: 'center', valign: 'middle' },
      headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 10 },
        1: { cellWidth: 22 },
      },
    });
    cursorY = (doc as any).lastAutoTable.finalY + 6;
  }

  // Page 2+: Workload Recap (Kode Guru, JM, TM, TB, JK)
  doc.addPage();
  addOfficialHeader(doc, 'DAFTAR KODE GURU & REKAP BEBAN MENGAJAR', config);
  const { teacherSummaries, classTotals } = computeWorkloadSummary(
    teacherCodes,
    entries,
    timeSlots,
    classNames
  );

  const wlHead = [['Kode', 'Nama Guru / Mata Pelajaran', ...classNames, 'JM', 'TM', 'TB', 'JK']];
  const wlBody: any[] = [];
  for (const ts of teacherSummaries) {
    ts.rows.forEach((r, idx) => {
      wlBody.push([
        r.codeItem.code,
        `${r.codeItem.teacherName} — ${r.codeItem.subjectName}`,
        ...classNames.map((cn) => (r.perClass[cn] ? String(r.perClass[cn]) : '')),
        String(r.jm),
        idx === 0 ? String(ts.totalTm || '') : '',
        idx === 0 ? String(ts.totalTb || '') : '',
        idx === 0 ? String(ts.totalJk) : '',
      ]);
    });
  }
  wlBody.push([
    '',
    'TOTAL JP PER KELAS',
    ...classNames.map((cn) => String(classTotals[cn] || 0)),
    String(Object.values(classTotals).reduce((a, b) => a + b, 0)),
    '',
    '',
    '',
  ]);

  autoTable(doc, {
    startY: 36,
    head: wlHead,
    body: wlBody,
    theme: 'grid',
    margin: { left: 10, right: 10 },
    styles: { fontSize: 6.2, cellPadding: 1.2, valign: 'middle' },
    headStyles: { fillColor: [15, 23, 42], textColor: 255, halign: 'center' },
    columnStyles: {
      0: { cellWidth: 12, halign: 'center', fontStyle: 'bold' },
      1: { cellWidth: 62 },
    },
  });

  // Support Duties & Pembudi + Wali Kelas
  let dutyY = (doc as any).lastAutoTable.finalY + 8;
  if (dutyY > 140) {
    doc.addPage();
    dutyY = 16;
  }

  const dutyRows = DAY_LIST.map((d) => {
    const piket = duties.find((x) => x.dayOfWeek === d && x.dutyType === 'GURU_PIKET');
    const sapa = duties.find((x) => x.dayOfWeek === d && x.dutyType === 'PIKET_SAPA');
    return [
      DAY_LABELS[d],
      piket?.members.map((m) => m.teacherName).join(', ') || '-',
      sapa?.members.map((m) => m.teacherName).join(', ') || '-',
      config.pembudiPrograms[String(d) as '1' | '2' | '3' | '4' | '5'] || '-',
    ];
  });

  autoTable(doc, {
    startY: dutyY,
    head: [['Hari', 'Guru Piket Harian', 'Piket SAPA (Salam Pagi)', 'Program Pembudi']],
    body: dutyRows,
    theme: 'grid',
    margin: { left: 12, right: 12 },
    styles: { fontSize: 7.5, cellPadding: 2 },
    headStyles: { fillColor: [30, 58, 138], textColor: 255 },
  });

  const afterDutyY = (doc as any).lastAutoTable.finalY + 6;
  const waliRows = classes.map((c) => [c.nama, c.waliKelas || '-']);
  autoTable(doc, {
    startY: afterDutyY,
    head: [['Kelas / Rombel', 'Wali Kelas']],
    body: waliRows,
    theme: 'grid',
    margin: { left: 12, right: 165 },
    styles: { fontSize: 7.5, cellPadding: 1.8 },
    headStyles: { fillColor: [51, 65, 85], textColor: 255 },
  });

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8);
  doc.text(
    `Kegiatan Rutin Harian: ${config.pembudiPrograms.daily || '-'}`,
    12,
    (doc as any).lastAutoTable.finalY + 6
  );

  addSignatureBlock(doc, config, (doc as any).lastAutoTable.finalY + 4);
  doc.save(`Jadwal-Resmi-SMAN3-${config.academicYear.replace('/', '-')}-${config.semester}.pdf`);
}

/**
 * Individual Teacher Schedule PDF
 */
export function exportTeacherSchedulePdf(params: {
  config: ScheduleConfig;
  timeSlots: ScheduleTimeSlot[];
  entries: ScheduleEntry[];
  duties: ScheduleSupportDuty[];
  teacherId: string;
  teacherName: string;
}) {
  const { config, timeSlots, entries, duties, teacherId, teacherName } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  addOfficialHeader(doc, `JADWAL MENGAJAR — ${teacherName.toUpperCase()}`, config);

  const slotMap = new Map<string, ScheduleTimeSlot>();
  timeSlots.forEach((s) => slotMap.set(s.id, s));

  const rows: string[][] = [];
  for (const day of DAY_LIST) {
    const dayEntries = entries
      .filter((e) => e.dayOfWeek === day && e.assignments.some((a) => a.teacherId === teacherId))
      .map((e) => ({ entry: e, slot: slotMap.get(e.timeSlotId) }))
      .filter((x): x is { entry: ScheduleEntry; slot: ScheduleTimeSlot } => Boolean(x.slot))
      .sort((a, b) => a.slot.sortOrder - b.slot.sortOrder);

    for (const { entry, slot } of dayEntries) {
      const myAssign = entry.assignments.filter((a) => a.teacherId === teacherId);
      rows.push([
        DAY_LABELS[day as DayOfWeek],
        slot.periodNumber !== null ? `Jam ke-${slot.periodNumber}` : '-',
        `${slot.startTime}–${slot.endTime} WIB`,
        entry.className,
        myAssign.map((a) => `${a.code} — ${a.subjectName}`).join(', '),
      ]);
    }
  }

  autoTable(doc, {
    startY: 38,
    head: [['Hari', 'Jam Ke', 'Pukul', 'Kelas', 'Kode & Mata Pelajaran']],
    body: rows.length > 0 ? rows : [['-', '-', '-', '-', 'Belum ada jadwal mengajar pada semester ini']],
    theme: 'grid',
    margin: { left: 14, right: 14 },
    styles: { fontSize: 9, cellPadding: 2.5 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
  });

  const myDuties = DAY_LIST.flatMap((d) =>
    duties
      .filter((du) => du.dayOfWeek === d && du.memberIds.includes(teacherId))
      .map((du) => [DAY_LABELS[d], du.dutyType === 'GURU_PIKET' ? 'Guru Piket Harian' : 'Piket SAPA (Salam Pagi)'])
  );

  let nextY = (doc as any).lastAutoTable.finalY + 8;
  if (myDuties.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('Tugas Tambahan Harian:', 14, nextY);
    autoTable(doc, {
      startY: nextY + 3,
      head: [['Hari', 'Tugas']],
      body: myDuties,
      theme: 'grid',
      margin: { left: 14, right: 14 },
      styles: { fontSize: 9, cellPadding: 2 },
      headStyles: { fillColor: [30, 58, 138], textColor: 255 },
    });
    nextY = (doc as any).lastAutoTable.finalY + 10;
  }

  addSignatureBlock(doc, config, nextY);
  const safeName = teacherName.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 40);
  doc.save(`Jadwal-Guru-${safeName}.pdf`);
}

/**
 * Per-Class Schedule PDF
 */
export function exportClassSchedulePdf(params: {
  config: ScheduleConfig;
  timeSlots: ScheduleTimeSlot[];
  entries: ScheduleEntry[];
  classItem: ClassItem;
}) {
  const { config, timeSlots, entries, classItem } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  addOfficialHeader(doc, `JADWAL KELAS ${classItem.nama} (Wali Kelas: ${classItem.waliKelas || '-'})`, config);

  const entryMap = new Map<string, ScheduleEntry>();
  entries
    .filter((e) => e.classId === classItem.id)
    .forEach((e) => entryMap.set(`${e.dayOfWeek}__${e.timeSlotId}`, e));

  let y = 38;
  for (const day of DAY_LIST) {
    const daySlots = timeSlots
      .filter((s) => s.dayOfWeek === day)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    if (daySlots.length === 0) continue;

    if (y > 220) {
      doc.addPage();
      y = 18;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(DAY_LABELS[day], 14, y);

    const body = daySlots.map((slot) => {
      const jam = slot.periodNumber !== null ? String(slot.periodNumber) : '-';
      const pukul = `${slot.startTime}–${slot.endTime}`;
      if (slot.slotType === 'KBM' || slot.slotType === 'PENDALAMAN') {
        const e = entryMap.get(`${day}__${slot.id}`);
        const desc = e
          ? e.assignments.map((a) => `${a.code} • ${a.subjectName} (${a.teacherName})`).join(' / ')
          : '-';
        return [jam, pukul, desc];
      }
      return [jam, pukul, slot.label];
    });

    autoTable(doc, {
      startY: y + 2,
      head: [['Jam', 'Pukul', 'Mata Pelajaran & Guru']],
      body,
      theme: 'grid',
      margin: { left: 14, right: 14 },
      styles: { fontSize: 7.5, cellPadding: 1.4 },
      headStyles: { fillColor: [30, 41, 59], textColor: 255 },
      columnStyles: { 0: { cellWidth: 12, halign: 'center' }, 1: { cellWidth: 28, halign: 'center' } },
    });
    y = (doc as any).lastAutoTable.finalY + 6;
  }

  addSignatureBlock(doc, config, y + 4);
  doc.save(`Jadwal-Kelas-${classItem.nama.replace(/[^a-zA-Z0-9]+/g, '_')}.pdf`);
}
