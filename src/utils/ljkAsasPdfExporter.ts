import { jsPDF } from 'jspdf';
import {
  DEFAULT_LJK_ASAS_LOGO_URL,
  LJK_ASAS_PETUNJUK_PENGISIAN,
  LjkAsasTemplateConfig,
  normalizeHexColor,
} from '../types/ljkAsas';

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = normalizeHexColor(hex).replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function mixWithWhite(rgb: [number, number, number], tintWeight: number): [number, number, number] {
  return [
    Math.round(255 * (1 - tintWeight) + rgb[0] * tintWeight),
    Math.round(255 * (1 - tintWeight) + rgb[1] * tintWeight),
    Math.round(255 * (1 - tintWeight) + rgb[2] * tintWeight),
  ];
}

const LOCAL_DEFAULT_LOGO_PATH = '/assets/ljk-asas-logo.png';

async function loadImageElementFromBlobUrl(blob: Blob): Promise<HTMLImageElement> {
  const objUrl = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = (e) => reject(e);
      img.src = objUrl;
    });
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

async function fetchImageElement(url: string): Promise<HTMLImageElement | null> {
  if (!url) return null;

  if (url.startsWith('data:')) {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = (e) => reject(e);
      img.src = url;
    });
  }

  // 1. Try direct fetch (works for same-origin or CORS-enabled hosts)
  try {
    const res = await fetch(url, { mode: url.startsWith('/') ? 'same-origin' : 'cors' });
    if (res.ok) {
      const blob = await res.blob();
      if (blob.size > 0) return await loadImageElementFromBlobUrl(blob);
    }
  } catch {
    // Expected for external hosts without Access-Control-Allow-Origin (e.g. iili.io)
  }

  // 2. Try same-origin server proxy for HTTPS URLs (bypasses CORS cleanly)
  if (url.startsWith('https://')) {
    try {
      const proxyRes = await fetch(`/api/proxy-image?url=${encodeURIComponent(url)}`);
      if (proxyRes.ok) {
        const blob = await proxyRes.blob();
        if (blob.size > 0) return await loadImageElementFromBlobUrl(blob);
      }
    } catch {
      // Fallback below
    }
  }

  // 3. Try local bundled fallback asset for default school logo (works even offline)
  try {
    const localRes = await fetch(LOCAL_DEFAULT_LOGO_PATH);
    if (localRes.ok) {
      const blob = await localRes.blob();
      if (blob.size > 0) return await loadImageElementFromBlobUrl(blob);
    }
  } catch {
    // Ignore
  }

  return null;
}

async function loadImageAsPngDataUrl(url: string): Promise<{ dataUrl: string; width: number; height: number } | null> {
  const targetUrl = url || DEFAULT_LJK_ASAS_LOGO_URL;
  try {
    let imgEl = await fetchImageElement(targetUrl);
    if (!imgEl && targetUrl !== DEFAULT_LJK_ASAS_LOGO_URL) {
      imgEl = await fetchImageElement(DEFAULT_LJK_ASAS_LOGO_URL);
    }
    if (!imgEl) return null;

    const srcW = imgEl.naturalWidth || imgEl.width || 240;
    const srcH = imgEl.naturalHeight || imgEl.height || 240;
    const maxDim = 720;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(srcW * scale));
    canvas.height = Math.max(1, Math.round(srcH * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(imgEl, 0, 0, canvas.width, canvas.height);
    return {
      dataUrl: canvas.toDataURL('image/png'),
      width: canvas.width,
      height: canvas.height,
    };
  } catch {
    return null;
  }
}

function drawBubble(
  doc: jsPDF,
  cx: number,
  cy: number,
  r: number,
  label: string,
  rgb: [number, number, number],
  fontSizePt = 5.4
) {
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(0.24);
  doc.circle(cx, cy, r, 'FD');
  if (label) {
    doc.setTextColor(rgb[0], rgb[1], rgb[2]);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(fontSizePt);
    doc.text(label, cx, cy + fontSizePt * 0.125, { align: 'center' });
  }
}

export async function exportLjkAsasA4Pdf(config: LjkAsasTemplateConfig): Promise<void> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const rgb = hexToRgbTuple(config.themeHex);
  const tintRgb = mixWithWhite(rgb, 0.08);
  const softTintRgb = mixWithWhite(rgb, 0.045);

  const marginX = 11;
  const pageW = 210;
  const contentW = pageW - marginX * 2; // 188mm

  // 4 Fiducial Anchors (#000000 ALWAYS)
  const fidLeftX = marginX + 34;
  const fidRightX = marginX + contentW - 34;
  const fidTopY = 10.6;
  const fidBottomY = 286.6;
  doc.setFillColor(0, 0, 0);
  doc.circle(fidLeftX, fidTopY, 2.2, 'F');
  doc.circle(fidRightX, fidTopY, 2.2, 'F');
  doc.circle(fidLeftX, fidBottomY, 2.2, 'F');
  doc.circle(fidRightX, fidBottomY, 2.2, 'F');

  // 1. HEADER (y = 14.5 .. 47)
  const headerY = 14.5;
  const headerH = 33.5;
  const headerLeftW = contentW * 0.42;
  const headerRightW = contentW - headerLeftW;

  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(0.45);
  doc.rect(marginX, headerY, contentW, headerH);
  doc.line(marginX + headerLeftW, headerY, marginX + headerLeftW, headerY + headerH);

  // Logo
  const logoImg = await loadImageAsPngDataUrl(config.logoUrl || DEFAULT_LJK_ASAS_LOGO_URL);
  if (logoImg) {
    const maxW = headerLeftW - 14;
    const maxH = headerH - 9.5;
    const ratio = Math.min(maxW / logoImg.width, maxH / logoImg.height);
    const drawW = logoImg.width * ratio;
    const drawH = logoImg.height * ratio;
    const imgX = marginX + (headerLeftW - drawW) / 2;
    const imgY = headerY + (headerH - 7 - drawH) / 2;
    doc.addImage(logoImg.dataUrl, 'PNG', imgX, imgY, drawW, drawH, 'LJK_LOGO', 'FAST');
  }

  // Banner "LEMBAR JAWABAN KOMPUTER"
  const bannerStripH = 7;
  doc.setFillColor(rgb[0], rgb[1], rgb[2]);
  doc.rect(marginX, headerY + headerH - bannerStripH, headerLeftW, bannerStripH, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('times', 'bold');
  doc.setFontSize(9.5);
  doc.text('LEMBAR JAWABAN KOMPUTER', marginX + headerLeftW / 2, headerY + headerH - 2.3, { align: 'center' });

  // Petunjuk Pengisian (kanan)
  const pX = marginX + headerLeftW + 3;
  let pY = headerY + 4.4;
  doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('Petunjuk Pengisian', pX, pY);
  pY += 3.5;

  LJK_ASAS_PETUNJUK_PENGISIAN.forEach((rule, idx) => {
    const isLast = idx === LJK_ASAS_PETUNJUK_PENGISIAN.length - 1;
    doc.setFont('helvetica', isLast ? 'bold' : 'normal');
    doc.setFontSize(6.1);
    doc.text(`${idx + 1}.`, pX, pY);
    const wrapped = doc.splitTextToSize(rule, headerRightW - 10);
    doc.text(wrapped, pX + 3.8, pY);
    pY += wrapped.length * 2.75 + 0.35;
  });

  // 2. TITLE BANNER (y = 49.8 .. 61.2)
  const titleY = headerY + headerH + 2;
  const titleH = 11.4;
  doc.setFillColor(softTintRgb[0], softTintRgb[1], softTintRgb[2]);
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(0.45);
  doc.rect(marginX, titleY, contentW, titleH, 'FD');

  doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  doc.setFont('times', 'bold');
  doc.setFontSize(10.8);
  doc.text(config.judulBaris1.toUpperCase(), marginX + contentW / 2, titleY + 4.6, { align: 'center' });
  doc.setFontSize(10.3);
  doc.text(config.judulBaris2.toUpperCase(), marginX + contentW / 2, titleY + 9.4, { align: 'center' });

  // 3. MIDDLE BLOCK (y = 63.2 .. 197.5)
  const midY = titleY + titleH + 2;
  const midH = 134.5;
  const gapMid = 2.4;
  const leftW = (contentW - gapMid) * 0.465;
  const rightW = contentW - gapMid - leftW;
  const rightX = marginX + leftW + gapMid;

  // 3a. NAMA PESERTA (21 x 26 A-Z)
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(0.45);
  doc.rect(marginX, midY, leftW, midH);

  const boxHeadH = 5.2;
  const letterInputH = 4.6;
  doc.setFillColor(tintRgb[0], tintRgb[1], tintRgb[2]);
  doc.rect(marginX, midY, leftW, boxHeadH, 'FD');
  doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.text('NAMA PESERTA', marginX + leftW / 2, midY + 3.6, { align: 'center' });

  const namaCols = 21;
  const namaColW = leftW / namaCols;
  const inputRowY = midY + boxHeadH;
  doc.line(marginX, inputRowY + letterInputH, marginX + leftW, inputRowY + letterInputH);
  doc.setLineWidth(0.22);
  for (let c = 1; c < namaCols; c++) {
    const lx = marginX + c * namaColW;
    doc.line(lx, inputRowY, lx, inputRowY + letterInputH);
  }

  const gridTopY = inputRowY + letterInputH + 2.4;
  const gridAvailH = midH - boxHeadH - letterInputH - 4.2;
  const rowStepY = gridAvailH / 25;
  for (let r = 0; r < 26; r++) {
    const ch = String.fromCharCode(65 + r);
    const cy = gridTopY + r * rowStepY;
    for (let c = 0; c < namaCols; c++) {
      const cx = marginX + c * namaColW + namaColW / 2;
      drawBubble(doc, cx, cy, 1.5, ch, rgb, 4.9);
    }
  }

  // 3b. NOMOR PESERTA & TGL LAHIR
  const row1H = 55.5;
  const noW = (rightW - 2) * 0.67;
  const tglW = rightW - 2 - noW;
  const tglX = rightX + noW + 2;

  // NOMOR PESERTA (XX-XXX-XXX-X)
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(0.45);
  doc.rect(rightX, midY, noW, row1H);
  doc.setFillColor(tintRgb[0], tintRgb[1], tintRgb[2]);
  doc.rect(rightX, midY, noW, boxHeadH, 'FD');
  doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('NOMOR PESERTA', rightX + noW / 2, midY + 3.6, { align: 'center' });

  const noCols = ['D', 'D', '-', 'D', 'D', 'D', '-', 'D', 'D', 'D', '-', 'D'];
  const noColW = noW / noCols.length;
  doc.line(rightX, midY + boxHeadH + letterInputH, rightX + noW, midY + boxHeadH + letterInputH);
  doc.setLineWidth(0.22);
  noCols.forEach((typ, c) => {
    const lx = rightX + c * noColW;
    if (c > 0) doc.line(lx, midY + boxHeadH, lx, midY + boxHeadH + letterInputH);
    if (typ === '-') {
      doc.setTextColor(rgb[0], rgb[1], rgb[2]);
      doc.setFontSize(8);
      doc.text('-', lx + noColW / 2, midY + boxHeadH + 3.2, { align: 'center' });
    }
  });

  const digitTopY = midY + boxHeadH + letterInputH + 2.8;
  const digitStepY = (row1H - boxHeadH - letterInputH - 4.8) / 9;
  for (let d = 0; d <= 9; d++) {
    const cy = digitTopY + d * digitStepY;
    noCols.forEach((typ, c) => {
      if (typ === 'D') {
        drawBubble(doc, rightX + c * noColW + noColW / 2, cy, 1.55, String(d), rgb, 5.1);
      }
    });
  }

  // TGL LAHIR
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(0.45);
  doc.rect(tglX, midY, tglW, row1H);
  doc.setFillColor(tintRgb[0], tintRgb[1], tintRgb[2]);
  doc.rect(tglX, midY, tglW, boxHeadH, 'FD');
  doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('TGL LAHIR', tglX + tglW / 2, midY + 3.6, { align: 'center' });

  const tglMax = [3, 9, 1, 9, 9, 9];
  const tglColW = tglW / 6;
  doc.line(tglX, midY + boxHeadH + letterInputH, tglX + tglW, midY + boxHeadH + letterInputH);
  for (let c = 1; c < 6; c++) {
    doc.setLineWidth(c === 2 || c === 4 ? 0.35 : 0.2);
    doc.line(tglX + c * tglColW, midY + boxHeadH, tglX + c * tglColW, midY + boxHeadH + letterInputH);
  }
  for (let d = 0; d <= 9; d++) {
    const cy = digitTopY + d * digitStepY;
    tglMax.forEach((maxD, c) => {
      if (d <= maxD) {
        drawBubble(doc, tglX + c * tglColW + tglColW / 2, cy, 1.5, String(d), rgb, 5);
      }
    });
  }

  // 3c. MATA PELAJARAN (3 Kolom Dinamis)
  const mapelY = midY + row1H + 2;
  const row3H = 26.5;
  const mapelH = midH - row1H - row3H - 4;
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(0.45);
  doc.rect(rightX, mapelY, rightW, mapelH);
  doc.setFillColor(tintRgb[0], tintRgb[1], tintRgb[2]);
  doc.rect(rightX, mapelY, rightW, boxHeadH, 'FD');
  doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('MATA PELAJARAN', rightX + rightW / 2, mapelY + 3.6, { align: 'center' });

  const subjList = config.mataPelajaran.filter((s) => s.trim().length > 0);
  const perCol = Math.max(1, Math.ceil(subjList.length / 3));
  const mapelColW = (rightW - 4) / 3;
  const mapelBodyY = mapelY + boxHeadH + 2.8;
  const mapelStepY = Math.min(6.4, (mapelH - boxHeadH - 4.5) / Math.max(1, perCol - 0.5));
  const mapelFont = perCol > 8 ? 5.1 : perCol > 6 ? 5.6 : 6.1;

  for (let c = 0; c < 3; c++) {
    const colItems = subjList.slice(c * perCol, (c + 1) * perCol);
    const colBaseX = rightX + 2.2 + c * mapelColW;
    colItems.forEach((subj, r) => {
      const cy = mapelBodyY + r * mapelStepY;
      drawBubble(doc, colBaseX + 1.8, cy, 1.5, '', rgb, 5);
      doc.setTextColor(rgb[0], rgb[1], rgb[2]);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(mapelFont);
      const clipped = subj.length > 21 ? `${subj.slice(0, 20)}..` : subj;
      doc.text(clipped, colBaseX + 4.3, cy + 0.8);
    });
  }

  // 3d. PROG STUDI | KODE SOAL | ASAL SEKOLAH & TANDA TANGAN
  const row3Y = mapelY + mapelH + 2;
  const gap3 = 1.8;
  const prodiW = (rightW - gap3 * 2) * 0.19;
  const kodeW = (rightW - gap3 * 2) * 0.16;
  const ttdW = rightW - gap3 * 2 - prodiW - kodeW;
  const kodeX = rightX + prodiW + gap3;
  const ttdX = kodeX + kodeW + gap3;

  // PROG STUDI
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(0.45);
  doc.rect(rightX, row3Y, prodiW, row3H);
  doc.setFillColor(tintRgb[0], tintRgb[1], tintRgb[2]);
  doc.rect(rightX, row3Y, prodiW, 6.2, 'FD');
  doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.2);
  doc.text('PROG\nSTUDI', rightX + prodiW / 2, row3Y + 2.5, { align: 'center' });
  (config.progStudiList.length ? config.progStudiList : ['IPA', 'IPS']).slice(0, 4).forEach((p, i) => {
    const cy = row3Y + 10.5 + i * 4.5;
    drawBubble(doc, rightX + 3.2, cy, 1.45, '', rgb, 5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6);
    doc.text(p.slice(0, 6), rightX + 5.7, cy + 0.7);
  });

  // KODE SOAL
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(0.45);
  doc.rect(kodeX, row3Y, kodeW, row3H);
  doc.setFillColor(tintRgb[0], tintRgb[1], tintRgb[2]);
  doc.rect(kodeX, row3Y, kodeW, 6.2, 'FD');
  doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.2);
  doc.text('KODE\nSOAL', kodeX + kodeW / 2, row3Y + 2.5, { align: 'center' });
  (config.kodeSoalList.length ? config.kodeSoalList : ['A', 'B']).slice(0, 4).forEach((k, i) => {
    const cy = row3Y + 10.5 + i * 4.5;
    drawBubble(doc, kodeX + 3.2, cy, 1.45, '', rgb, 5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.4);
    doc.text(k.slice(0, 4), kodeX + 5.7, cy + 0.7);
  });

  // ASAL SEKOLAH & TANDA TANGAN
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(0.45);
  doc.rect(ttdX, row3Y, ttdW, row3H);
  doc.line(ttdX, row3Y + 5.5, ttdX + ttdW, row3Y + 5.5);
  doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.7);
  doc.text('ASAL SEKOLAH:', ttdX + 2, row3Y + 3.7);
  if (config.showAsalSekolahPrefill && config.asalSekolah) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6);
    doc.text(config.asalSekolah.toUpperCase().slice(0, 34), ttdX + 20.5, row3Y + 3.7);
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.6);
  doc.text('TANDA TANGAN', ttdX + ttdW / 2, row3Y + 9.2, { align: 'center' });

  // 4. BLOK BAWAH: JAWABAN (y = 200.2 .. 281.5)
  const jawY = midY + midH + 2.5;
  const jawH = 81;
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(0.45);
  doc.rect(marginX, jawY, contentW, jawH);
  doc.setFillColor(tintRgb[0], tintRgb[1], tintRgb[2]);
  doc.rect(marginX, jawY, contentW, boxHeadH, 'FD');
  doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('JAWABAN (Pilih Jawaban Yang Paling Benar)', marginX + contentW / 2, jawY + 3.6, { align: 'center' });

  const totalQ = config.jumlahSoal === 30 || config.jumlahSoal === 40 || config.jumlahSoal === 50 ? config.jumlahSoal : 50;
  const qCols = totalQ / 10;
  const choices = config.opsiJawaban === 'A-D' ? ['A', 'B', 'C', 'D'] : ['A', 'B', 'C', 'D', 'E'];

  const jawPadX = 3.5;
  const jawColW = (contentW - jawPadX * 2) / qCols;
  const jawRowTopY = jawY + boxHeadH + 5.2;
  const jawRowStepY = (jawH - boxHeadH - 8.2) / 9;

  for (let c = 0; c < qCols; c++) {
    const colStartX = marginX + jawPadX + c * jawColW;
    for (let r = 0; r < 10; r++) {
      const qNum = c * 10 + r + 1;
      const cy = jawRowTopY + r * jawRowStepY;

      doc.setTextColor(rgb[0], rgb[1], rgb[2]);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.text(String(qNum), colStartX + 4.5, cy + 0.9, { align: 'right' });

      const bubblesStart = colStartX + 8.4;
      const bubbleGap = choices.length === 4 ? 5.6 : 4.8;
      choices.forEach((opt, oIdx) => {
        drawBubble(doc, bubblesStart + oIdx * bubbleGap, cy, 1.75, opt, rgb, 5.6);
      });
    }
  }

  const safeTitle = (config.judulBaris1 || 'LJK_ASAS')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 40);
  doc.save(`${safeTitle}_A4.pdf`);
}
