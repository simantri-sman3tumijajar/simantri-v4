import React from 'react';
import {
  DEFAULT_LJK_ASAS_LOGO_URL,
  LJK_ASAS_PETUNJUK_PENGISIAN,
  LjkAsasTemplateConfig,
  hexToRgba,
  normalizeHexColor,
} from '../../types/ljkAsas';

interface LjkAsasSheetA4Props {
  config: LjkAsasTemplateConfig;
  className?: string;
}

const LETTERS_A_TO_Z = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));
const NAMA_COLS = 21;

type NomorColSpec =
  | { type: 'digit'; index: number }
  | { type: 'dash'; index: number };

const NOMOR_PESERTA_COLS: NomorColSpec[] = [
  { type: 'digit', index: 0 },
  { type: 'digit', index: 1 },
  { type: 'dash', index: 2 },
  { type: 'digit', index: 3 },
  { type: 'digit', index: 4 },
  { type: 'digit', index: 5 },
  { type: 'dash', index: 6 },
  { type: 'digit', index: 7 },
  { type: 'digit', index: 8 },
  { type: 'digit', index: 9 },
  { type: 'dash', index: 10 },
  { type: 'digit', index: 11 },
];

const TGL_LAHIR_COLS: Array<{ maxDigit: number; groupEnd?: boolean }> = [
  { maxDigit: 3 },
  { maxDigit: 9, groupEnd: true },
  { maxDigit: 1 },
  { maxDigit: 9, groupEnd: true },
  { maxDigit: 9 },
  { maxDigit: 9 },
];

const DIGITS_0_TO_9 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function distributeSubjectsIntoColumns(subjects: string[], columnCount = 3): string[][] {
  const clean = subjects.filter((s) => s.trim().length > 0);
  const rowsPerCol = Math.max(1, Math.ceil(clean.length / columnCount));
  const cols: string[][] = [];
  for (let c = 0; c < columnCount; c++) {
    cols.push(clean.slice(c * rowsPerCol, (c + 1) * rowsPerCol));
  }
  return cols;
}

export const LjkAsasSheetA4: React.FC<LjkAsasSheetA4Props> = ({ config, className = '' }) => {
  const theme = normalizeHexColor(config.themeHex, '#1e293b');
  const tintBg = hexToRgba(theme, 0.08);
  const softTintBg = hexToRgba(theme, 0.045);

  const subjectColumns = distributeSubjectsIntoColumns(config.mataPelajaran, 3);
  const subjectRowsCount = Math.max(4, ...subjectColumns.map((col) => col.length));
  const subjectFontPx = subjectRowsCount > 8 ? '6.6px' : subjectRowsCount > 6 ? '7.2px' : '8px';

  const totalQuestions = config.jumlahSoal === 30 || config.jumlahSoal === 40 || config.jumlahSoal === 50 ? config.jumlahSoal : 50;
  const answerColCount = totalQuestions / 10;
  const answerChoices = config.opsiJawaban === 'A-D' ? ['A', 'B', 'C', 'D'] : ['A', 'B', 'C', 'D', 'E'];

  const progList = config.progStudiList.length > 0 ? config.progStudiList : ['IPA', 'IPS'];
  const kodeList = config.kodeSoalList.length > 0 ? config.kodeSoalList : ['A', 'B'];

  const renderBubble = (label: string, sizePx = 11.5, fontSizePx = 7.4) => (
    <span
      style={{
        width: `${sizePx}px`,
        height: `${sizePx}px`,
        borderColor: theme,
        color: theme,
        fontSize: `${fontSizePx}px`,
        lineHeight: `${sizePx - 1.5}px`,
      }}
      className="inline-flex items-center justify-center rounded-full border bg-white font-semibold select-none shrink-0"
    >
      {label}
    </span>
  );

  return (
    <div
      style={{
        width: '210mm',
        height: '297mm',
        padding: '10mm 11mm',
        color: theme,
        fontFamily: "'Plus Jakarta Sans', Arial, Helvetica, sans-serif",
      }}
      className={`ljk-a4-print-page bg-white relative flex flex-col justify-between box-border select-none ${className}`}
    >
      {/* 2 Fiducial Marks Atas — SELALU HITAM PEKAT (#000000) di luar kotak */}
      <div className="w-full flex items-center justify-between px-[32mm] pb-[1.6mm] shrink-0">
        <div
          aria-label="Fiducial Top Left"
          style={{ width: '4.4mm', height: '4.4mm', backgroundColor: '#000000' }}
          className="rounded-full"
        />
        <div
          aria-label="Fiducial Top Right"
          style={{ width: '4.4mm', height: '4.4mm', backgroundColor: '#000000' }}
          className="rounded-full"
        />
      </div>

      {/* Kontainer Utama LJK */}
      <div className="flex-1 flex flex-col gap-[1.8mm] min-h-0">
        {/* 1. HEADER ATAS: Logo + LEMBAR JAWABAN KOMPUTER (42%) | Petunjuk Pengisian (58%) */}
        <div
          style={{ borderColor: theme }}
          className="grid grid-cols-[42%_58%] border-[1.4px] shrink-0"
        >
          <div
            style={{ borderColor: theme }}
            className="border-r-[1.4px] flex flex-col justify-between bg-white"
          >
            <div className="flex-1 flex items-center justify-center py-[2mm] px-[2mm]">
              <img
                src={config.logoUrl || DEFAULT_LJK_ASAS_LOGO_URL}
                alt="Logo Sekolah"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  const target = e.currentTarget;
                  if (!target.dataset.fallbackApplied) {
                    target.dataset.fallbackApplied = '1';
                    target.src = '/assets/ljk-asas-logo.png';
                  }
                }}
                style={{
                  maxHeight: '25mm',
                  maxWidth: '48mm',
                  objectFit: 'contain',
                }}
              />
            </div>
            <div
              style={{ backgroundColor: theme }}
              className="w-full py-[1.6mm] px-[2mm] text-center"
            >
              <span
                style={{ fontFamily: "'Times New Roman', Times, serif", letterSpacing: '0.03em' }}
                className="text-white font-bold text-[12px] tracking-wide uppercase leading-none block"
              >
                LEMBAR JAWABAN KOMPUTER
              </span>
            </div>
          </div>

          <div className="px-[3mm] py-[1.8mm] flex flex-col justify-center bg-white">
            <div
              style={{ color: theme }}
              className="text-[11px] font-bold mb-[0.8mm] leading-tight"
            >
              Petunjuk Pengisian
            </div>
            <ol
              style={{ color: theme }}
              className="list-none m-0 p-0 space-y-[0.35mm] text-[7.6px] leading-[1.24]"
            >
              {LJK_ASAS_PETUNJUK_PENGISIAN.map((rule, idx) => (
                <li key={idx} className="grid grid-cols-[11px_1fr] items-start gap-[1px]">
                  <span className="font-semibold tabular-nums">{idx + 1}.</span>
                  <span className={idx === LJK_ASAS_PETUNJUK_PENGISIAN.length - 1 ? 'font-bold' : ''}>
                    {rule}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>

        {/* 2. BANNER JUDUL UJIAN */}
        <div
          style={{ borderColor: theme, backgroundColor: softTintBg }}
          className="border-[1.4px] py-[1.6mm] px-[3mm] text-center shrink-0"
        >
          <div
            style={{ fontFamily: "'Times New Roman', Times, serif", color: theme }}
            className="font-bold text-[13px] leading-[1.2] uppercase tracking-[0.02em]"
          >
            {config.judulBaris1}
          </div>
          <div
            style={{ fontFamily: "'Times New Roman', Times, serif", color: theme }}
            className="font-bold text-[12.5px] leading-[1.2] uppercase tracking-[0.02em]"
          >
            {config.judulBaris2}
          </div>
        </div>

        {/* 3. BLOK TENGAH: NAMA PESERTA (46%) | NOMOR PESERTA + TGL LAHIR + MAPEL + PRODI/KODE/TTD (54%) */}
        <div className="grid grid-cols-[46.5%_53.5%] gap-[2mm] flex-1 min-h-0">
          {/* KOLOM KIRI: NAMA PESERTA (21 Kolom x 26 Baris A-Z) */}
          <div
            style={{ borderColor: theme }}
            className="border-[1.4px] flex flex-col bg-white overflow-hidden"
          >
            <div
              style={{ borderColor: theme, backgroundColor: tintBg, color: theme }}
              className="border-b-[1.2px] py-[1mm] text-center text-[10px] font-bold tracking-wider uppercase shrink-0"
            >
              NAMA PESERTA
            </div>

            {/* Baris Kotak Huruf Tulis Tangan (21 Kotak) */}
            <div
              style={{
                borderColor: theme,
                gridTemplateColumns: `repeat(${NAMA_COLS}, minmax(0, 1fr))`,
              }}
              className="grid border-b-[1.2px] shrink-0"
            >
              {Array.from({ length: NAMA_COLS }).map((_, colIdx) => (
                <div
                  key={colIdx}
                  style={{ borderColor: theme }}
                  className={`h-[4.4mm] bg-white ${colIdx < NAMA_COLS - 1 ? 'border-r-[0.8px]' : ''}`}
                />
              ))}
            </div>

            {/* Matriks 21 x 26 Bulatan A - Z */}
            <div className="flex-1 flex flex-col justify-between py-[1.2mm] px-[1.2mm] min-h-0">
              {LETTERS_A_TO_Z.map((letter) => (
                <div
                  key={letter}
                  style={{ gridTemplateColumns: `repeat(${NAMA_COLS}, minmax(0, 1fr))` }}
                  className="grid items-center justify-items-center"
                >
                  {Array.from({ length: NAMA_COLS }).map((_, colIdx) => (
                    <React.Fragment key={colIdx}>
                      {renderBubble(letter, 11.2, 6.8)}
                    </React.Fragment>
                  ))}
                </div>
              ))}
            </div>
          </div>

          {/* KOLOM KANAN: 3 SUSUNAN VERTIKAL */}
          <div className="flex flex-col gap-[1.8mm] min-h-0">
            {/* Susunan 1: NOMOR PESERTA & TGL LAHIR */}
            <div className="grid grid-cols-[67%_33%] gap-[1.8mm] shrink-0">
              {/* NOMOR PESERTA: XX-XXX-XXX-X */}
              <div
                style={{ borderColor: theme }}
                className="border-[1.4px] flex flex-col bg-white overflow-hidden"
              >
                <div
                  style={{ borderColor: theme, backgroundColor: tintBg, color: theme }}
                  className="border-b-[1.2px] py-[0.9mm] text-center text-[9.5px] font-bold tracking-wide uppercase"
                >
                  NOMOR PESERTA
                </div>
                <div
                  style={{
                    borderColor: theme,
                    gridTemplateColumns: `repeat(${NOMOR_PESERTA_COLS.length}, minmax(0, 1fr))`,
                  }}
                  className="grid border-b-[1.2px]"
                >
                  {NOMOR_PESERTA_COLS.map((spec, idx) => (
                    <div
                      key={spec.index}
                      style={{ borderColor: theme, color: theme }}
                      className={`h-[4.3mm] flex items-center justify-center text-[10px] font-bold bg-white ${
                        idx < NOMOR_PESERTA_COLS.length - 1 ? 'border-r-[0.8px]' : ''
                      }`}
                    >
                      {spec.type === 'dash' ? '–' : ''}
                    </div>
                  ))}
                </div>

                <div className="py-[1.1mm] px-[1mm] flex flex-col gap-[0.65mm]">
                  {DIGITS_0_TO_9.map((digit) => (
                    <div
                      key={digit}
                      style={{
                        gridTemplateColumns: `repeat(${NOMOR_PESERTA_COLS.length}, minmax(0, 1fr))`,
                      }}
                      className="grid items-center justify-items-center"
                    >
                      {NOMOR_PESERTA_COLS.map((spec) => (
                        <div key={spec.index} className="flex items-center justify-center h-[12px]">
                          {spec.type === 'digit' ? (
                            renderBubble(String(digit), 11.4, 7.2)
                          ) : (
                            <span className="w-[10px] h-[11px]" />
                          )}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>

              {/* TGL LAHIR: DD-MM-YY */}
              <div
                style={{ borderColor: theme }}
                className="border-[1.4px] flex flex-col bg-white overflow-hidden"
              >
                <div
                  style={{ borderColor: theme, backgroundColor: tintBg, color: theme }}
                  className="border-b-[1.2px] py-[0.9mm] text-center text-[9.5px] font-bold tracking-wide uppercase"
                >
                  TGL LAHIR
                </div>
                <div
                  style={{
                    borderColor: theme,
                    gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
                  }}
                  className="grid border-b-[1.2px]"
                >
                  {TGL_LAHIR_COLS.map((col, idx) => (
                    <div
                      key={idx}
                      style={{ borderColor: theme }}
                      className={`h-[4.3mm] bg-white ${
                        idx < 5 ? (col.groupEnd ? 'border-r-[1.3px]' : 'border-r-[0.7px]') : ''
                      }`}
                    />
                  ))}
                </div>

                <div className="py-[1.1mm] px-[1mm] flex flex-col gap-[0.65mm]">
                  {DIGITS_0_TO_9.map((digit) => (
                    <div
                      key={digit}
                      style={{ gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' }}
                      className="grid items-center justify-items-center"
                    >
                      {TGL_LAHIR_COLS.map((col, idx) => (
                        <div
                          key={idx}
                          style={{ borderColor: hexToRgba(theme, 0.25) }}
                          className={`w-full flex items-center justify-center h-[12px] ${
                            col.groupEnd ? 'border-r-[0.8px]' : ''
                          }`}
                        >
                          {digit <= col.maxDigit ? renderBubble(String(digit), 11.2, 7.2) : null}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Susunan 2: MATA PELAJARAN (3 Kolom Auto-Balancing) */}
            <div
              style={{ borderColor: theme }}
              className="border-[1.4px] flex flex-col bg-white flex-1 min-h-0 overflow-hidden"
            >
              <div
                style={{ borderColor: theme, backgroundColor: tintBg, color: theme }}
                className="border-b-[1.2px] py-[0.9mm] text-center text-[9.5px] font-bold tracking-wider uppercase shrink-0"
              >
                MATA PELAJARAN
              </div>
              <div className="grid grid-cols-3 gap-x-[1.6mm] px-[2mm] py-[1.6mm] flex-1 items-center min-h-0">
                {subjectColumns.map((colItems, cIdx) => (
                  <div key={cIdx} className="flex flex-col justify-between h-full gap-[0.7mm] min-w-0">
                    {colItems.map((subj, sIdx) => (
                      <div key={`${cIdx}-${sIdx}`} className="flex items-center gap-[1.3mm] min-w-0">
                        {renderBubble('', 11, 7)}
                        <span
                          style={{ fontSize: subjectFontPx, color: theme }}
                          className="leading-tight font-medium truncate"
                          title={subj}
                        >
                          {subj}
                        </span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            {/* Susunan 3: PROG STUDI | KODE SOAL | ASAL SEKOLAH + TANDA TANGAN */}
            <div className="grid grid-cols-[19%_16%_65%] gap-[1.6mm] h-[25.5mm] shrink-0">
              {/* PROG STUDI */}
              <div
                style={{ borderColor: theme }}
                className="border-[1.4px] flex flex-col bg-white overflow-hidden"
              >
                <div
                  style={{ borderColor: theme, backgroundColor: tintBg, color: theme }}
                  className="border-b-[1.2px] py-[0.7mm] px-[1px] text-center text-[7.5px] font-bold leading-tight uppercase"
                >
                  PROG STUDI
                </div>
                <div className="flex-1 flex flex-col justify-center gap-[1.3mm] px-[1.5mm] py-[1mm]">
                  {progList.slice(0, 4).map((p) => (
                    <div key={p} className="flex items-center gap-[1.1mm] min-w-0">
                      {renderBubble('', 10.8, 6.8)}
                      <span style={{ color: theme }} className="text-[7.5px] font-semibold truncate">
                        {p}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* KODE SOAL */}
              <div
                style={{ borderColor: theme }}
                className="border-[1.4px] flex flex-col bg-white overflow-hidden"
              >
                <div
                  style={{ borderColor: theme, backgroundColor: tintBg, color: theme }}
                  className="border-b-[1.2px] py-[0.7mm] px-[1px] text-center text-[7.5px] font-bold leading-tight uppercase"
                >
                  KODE SOAL
                </div>
                <div className="flex-1 flex flex-col justify-center gap-[1.3mm] px-[1.5mm] py-[1mm]">
                  {kodeList.slice(0, 4).map((k) => (
                    <div key={k} className="flex items-center gap-[1.1mm] min-w-0">
                      {renderBubble('', 10.8, 6.8)}
                      <span style={{ color: theme }} className="text-[8px] font-semibold truncate">
                        {k}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* ASAL SEKOLAH & TANDA TANGAN */}
              <div
                style={{ borderColor: theme }}
                className="border-[1.4px] flex flex-col bg-white overflow-hidden"
              >
                <div
                  style={{ borderColor: theme, color: theme }}
                  className="border-b-[1.1px] px-[2mm] py-[0.7mm] flex items-center gap-[1.5mm] h-[5.2mm] shrink-0"
                >
                  <span className="text-[6.8px] font-bold uppercase whitespace-nowrap">ASAL SEKOLAH:</span>
                  {config.showAsalSekolahPrefill && config.asalSekolah ? (
                    <span className="text-[7.5px] font-semibold uppercase truncate">{config.asalSekolah}</span>
                  ) : null}
                </div>
                <div className="flex-1 flex flex-col items-center justify-start pt-[0.9mm]">
                  <span style={{ color: theme }} className="text-[8px] font-bold uppercase tracking-wide">
                    TANDA TANGAN
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 4. BLOK BAWAH: JAWABAN (3 / 4 / 5 Kolom x 10 Soal) */}
        <div
          style={{ borderColor: theme }}
          className="border-[1.4px] flex flex-col bg-white shrink-0 overflow-hidden"
        >
          <div
            style={{ borderColor: theme, backgroundColor: tintBg, color: theme }}
            className="border-b-[1.2px] py-[1mm] text-center text-[9.8px] font-bold tracking-wide shrink-0"
          >
            JAWABAN <span className="font-semibold">(Pilih Jawaban Yang Paling Benar)</span>
          </div>

          <div
            style={{ gridTemplateColumns: `repeat(${answerColCount}, minmax(0, 1fr))` }}
            className="grid px-[2.5mm] py-[2.2mm] gap-x-[3mm]"
          >
            {Array.from({ length: answerColCount }).map((_, colIdx) => (
              <div key={colIdx} className="flex flex-col gap-[1.35mm]">
                {Array.from({ length: 10 }).map((__, rowIdx) => {
                  const qNum = colIdx * 10 + rowIdx + 1;
                  return (
                    <div key={qNum} className="flex items-center justify-between gap-[1mm]">
                      <span
                        style={{ color: theme }}
                        className="w-[15px] text-right pr-[2px] text-[8.2px] font-semibold tabular-nums shrink-0"
                      >
                        {qNum}
                      </span>
                      <div className="flex items-center justify-between flex-1 gap-[1.1mm]">
                        {answerChoices.map((opt) => (
                          <React.Fragment key={opt}>{renderBubble(opt, 12.2, 7.5)}</React.Fragment>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 2 Fiducial Marks Bawah — SELALU HITAM PEKAT (#000000) di luar kotak */}
      <div className="w-full flex items-center justify-between px-[32mm] pt-[1.6mm] shrink-0">
        <div
          aria-label="Fiducial Bottom Left"
          style={{ width: '4.4mm', height: '4.4mm', backgroundColor: '#000000' }}
          className="rounded-full"
        />
        <div
          aria-label="Fiducial Bottom Right"
          style={{ width: '4.4mm', height: '4.4mm', backgroundColor: '#000000' }}
          className="rounded-full"
        />
      </div>
    </div>
  );
};
