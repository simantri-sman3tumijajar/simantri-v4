/**
 * Client-Side Pre-Processor LJK ASAS Full-Page:
 * 1. Mendukung gambar kamera HP, hasil aplikasi scan Android (CamScanner/Adobe Scan/TapScanner/Lens),
 *    hasil mesin scan printer (JPEG/PNG/PDF), dan normalisasi orientasi EXIF upright.
 * 2. Rescaling resolusi tinggi (hingga 2048px, kualitas 0.94) agar grid 21x26 & 5x10 tetap tajam tanpa kompresi berlebih.
 * 3. Auto-Deteksi Karakteristik Scan (Crisp Scanner vs Camera Shadow/Colored Ink):
 *    - Scan printer / CamScanner B&W / Magic Color dipertahankan putih bersih (>= 248) tanpa digelapkan.
 *    - Foto kamera redup/berbayang/tinta warna diratakan pencahayaannya & ditonjolkan arsiran grafit 2B/pena hitam.
 */

export interface PreprocessedLjkAsasPhoto {
  enhancedDataUrl: string;
  originalDataUrl: string;
  width: number;
  height: number;
  isPdf?: boolean;
}

export function isPdfDataUrlOrFile(source: File | Blob | string): boolean {
  if (typeof source === 'string') {
    return /^data:application\/pdf(?:;|,)/i.test(source.trim());
  }
  const mime = String(source.type || '').toLowerCase();
  const name = String((source as File).name || '').toLowerCase();
  return mime === 'application/pdf' || name.endsWith('.pdf');
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.length > 0) {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca data berkas.'));
      }
    };
    reader.onerror = () => reject(new Error('Gagal membaca berkas.'));
    reader.readAsDataURL(blob);
  });
}

async function decodeUprightImageToCanvas(
  source: File | Blob | string,
  maxDimension: number
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const clampedMax = Math.max(1200, Math.min(2048, maxDimension));

  if (typeof createImageBitmap === 'function') {
    try {
      let blob: Blob;
      if (typeof source === 'string') {
        const res = await fetch(source);
        blob = await res.blob();
      } else {
        blob = source;
      }

      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      try {
        const srcW = bitmap.width;
        const srcH = bitmap.height;
        const longest = Math.max(srcW, srcH);
        const scale =
          longest > clampedMax
            ? clampedMax / longest
            : longest < 1500 && longest >= 700
            ? Math.min(1.4, 1500 / longest)
            : 1;
        const outW = Math.max(1, Math.round(srcW * scale));
        const outH = Math.max(1, Math.round(srcH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas context tidak tersedia.');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, 0, 0, outW, outH);
        return { canvas, width: outW, height: outH };
      } finally {
        bitmap.close();
      }
    } catch {
      // Fallback ke HTMLImageElement bila createImageBitmap(imageOrientation) tidak didukung
    }
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    let objUrl: string | null = null;
    el.onload = () => {
      if (objUrl) URL.revokeObjectURL(objUrl);
      resolve(el);
    };
    el.onerror = (err) => {
      if (objUrl) URL.revokeObjectURL(objUrl);
      reject(err);
    };
    if (typeof source === 'string') {
      el.src = source;
    } else {
      objUrl = URL.createObjectURL(source);
      el.src = objUrl;
    }
  });

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) {
    throw new Error('Dimensi gambar tidak valid.');
  }
  const longest = Math.max(srcW, srcH);
  const scale =
    longest > clampedMax
      ? clampedMax / longest
      : longest < 1500 && longest >= 700
      ? Math.min(1.4, 1500 / longest)
      : 1;
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas context tidak tersedia.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, outW, outH);
  return { canvas, width: outW, height: outH };
}

function resizeCanvasForReference(
  srcCanvas: HTMLCanvasElement,
  maxDim = 2048,
  jpegQuality = 0.94
): string {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const longest = Math.max(w, h);
  if (longest <= maxDim) {
    return srcCanvas.toDataURL('image/jpeg', jpegQuality);
  }
  const scale = maxDim / longest;
  const outW = Math.max(1, Math.round(w * scale));
  const outH = Math.max(1, Math.round(h * scale));
  const c = document.createElement('canvas');
  c.width = outW;
  c.height = outH;
  const ctx = c.getContext('2d');
  if (!ctx) return srcCanvas.toDataURL('image/jpeg', jpegQuality);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(srcCanvas, 0, 0, outW, outH);
  return c.toDataURL('image/jpeg', jpegQuality);
}

function applyInkResilientEnhancement(srcCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) return srcCanvas;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx) return srcCanvas;

  const srcImg = srcCtx.getImageData(0, 0, w, h);
  const dstImg = outCtx.createImageData(w, h);
  const s = srcImg.data;
  const d = dstImg.data;

  const gxCount = 6;
  const gyCount = 8;
  const tileMeans = new Float32Array(gxCount * gyCount);
  let globalSum = 0;
  let globalChromaSum = 0;
  let brightCount = 0;
  let globalCnt = 0;

  for (let gy = 0; gy < gyCount; gy++) {
    const y0 = Math.floor((gy / gyCount) * h);
    const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) / gyCount) * h));
    for (let gx = 0; gx < gxCount; gx++) {
      const x0 = Math.floor((gx / gxCount) * w);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) / gxCount) * w));
      let sum = 0;
      let cnt = 0;
      const stride = Math.max(3, Math.floor((x1 - x0) / 14));
      const yStride = Math.max(3, Math.floor((y1 - y0) / 14));
      for (let yy = y0; yy < y1; yy += yStride) {
        for (let xx = x0; xx < x1; xx += stride) {
          const p = (yy * w + xx) * 4;
          const r = s[p];
          const g = s[p + 1];
          const b = s[p + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          sum += lum;
          globalChromaSum += chroma;
          if (lum >= 200) brightCount++;
          cnt++;
          globalCnt++;
        }
      }
      const mean = cnt > 0 ? sum / cnt : 170;
      tileMeans[gy * gxCount + gx] = mean;
      globalSum += mean * Math.max(1, cnt);
    }
  }

  const avgLum = globalCnt > 0 ? globalSum / globalCnt : 170;
  const avgChroma = globalCnt > 0 ? globalChromaSum / globalCnt : 15;
  const brightRatio = globalCnt > 0 ? brightCount / globalCnt : 0.3;

  // Deteksi hasil scan printer / CamScanner B&W / Adobe Scan yang sudah putih bersih:
  // Jangan pernah menggelapkan kertas putih! Cukup pertahankan putih bersih & perdalam arsiran gelap.
  const isCrispScanner = avgChroma < 22 && (brightRatio > 0.45 || avgLum > 195);

  if (isCrispScanner) {
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      const r = s[p];
      const g = s[p + 1];
      const b = s[p + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      let outLum = lum;
      if (lum >= 212) {
        outLum = Math.min(255, 224 + ((lum - 212) / 43) * 31);
      } else if (lum <= 122) {
        outLum = Math.max(0, lum * 0.84);
      }
      const scale = lum > 1 ? outLum / lum : 1;
      d[p] = Math.max(0, Math.min(255, Math.round(r * scale)));
      d[p + 1] = Math.max(0, Math.min(255, Math.round(g * scale)));
      d[p + 2] = Math.max(0, Math.min(255, Math.round(b * scale)));
      d[p + 3] = 255;
    }
    outCtx.putImageData(dstImg, 0, 0);
    return outCanvas;
  }

  // Untuk foto kamera HP / bayangan miring / tinta warna LJK:
  // Target kertas terang bersih (218..234) agar bayangan terangkat tanpa menghilangkan arsiran tipis.
  const targetPaper = avgLum < 145 ? 218 : 232;
  const gainBlend = avgLum < 145 ? 0.56 : 0.42;

  for (let y = 0; y < h; y++) {
    const fy = (y / Math.max(1, h)) * (gyCount - 1);
    const gy0 = Math.floor(fy);
    const gy1 = Math.min(gyCount - 1, gy0 + 1);
    const ty = fy - gy0;

    for (let x = 0; x < w; x++) {
      const fx = (x / Math.max(1, w)) * (gxCount - 1);
      const gx0 = Math.floor(fx);
      const gx1 = Math.min(gxCount - 1, gx0 + 1);
      const tx = fx - gx0;

      const m00 = tileMeans[gy0 * gxCount + gx0];
      const m10 = tileMeans[gy0 * gxCount + gx1];
      const m01 = tileMeans[gy1 * gxCount + gx0];
      const m11 = tileMeans[gy1 * gxCount + gx1];
      const localMean = (m00 * (1 - tx) + m10 * tx) * (1 - ty) + (m01 * (1 - tx) + m11 * tx) * ty;

      const rawGain = targetPaper / Math.max(48, localMean);
      const factor = 1 + (Math.max(0.88, Math.min(1.75, rawGain)) - 1) * gainBlend;

      const p = (y * w + x) * 4;
      const r = s[p];
      const g = s[p + 1];
      const b = s[p + 2];

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC - minC;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      let outLum = lum * factor;
      // Redam tinta cetak berwarna template LJK (merah/biru/hijau/oranye/ungu) agar pensil 2B/pulpen hitam makin kontras
      if (chroma > 26 && lum > 68) {
        outLum = Math.min(255, outLum + Math.min(36, (chroma - 26) * 0.45));
      } else if (lum < 128 && chroma < 26) {
        // Pertegas arsiran grafit pensil & tinta hitam netral
        outLum = Math.max(0, outLum * 0.86);
      }

      const gray = Math.max(0, Math.min(255, Math.round(outLum)));
      const blendColor = 0.22;
      d[p] = Math.max(0, Math.min(255, Math.round(gray * (1 - blendColor) + Math.min(255, r * factor) * blendColor)));
      d[p + 1] = Math.max(0, Math.min(255, Math.round(gray * (1 - blendColor) + Math.min(255, g * factor) * blendColor)));
      d[p + 2] = Math.max(0, Math.min(255, Math.round(gray * (1 - blendColor) + Math.min(255, b * factor) * blendColor)));
      d[p + 3] = 255;
    }
  }

  outCtx.putImageData(dstImg, 0, 0);
  return outCanvas;
}

export async function preprocessLjkAsasPhoto(
  source: File | Blob | string,
  options: { maxDimension?: number; jpegQuality?: number } = {}
): Promise<PreprocessedLjkAsasPhoto> {
  if (isPdfDataUrlOrFile(source)) {
    const pdfDataUrl = typeof source === 'string' ? source : await blobToDataUrl(source);
    return {
      enhancedDataUrl: pdfDataUrl,
      originalDataUrl: pdfDataUrl,
      width: 0,
      height: 0,
      isPdf: true,
    };
  }

  const maxDimension = options.maxDimension ?? 2048;
  const jpegQuality = Math.max(0.85, Math.min(0.96, options.jpegQuality ?? 0.94));

  try {
    const { canvas, width, height } = await decodeUprightImageToCanvas(source, maxDimension);
    const originalDataUrl = resizeCanvasForReference(canvas, maxDimension, jpegQuality);
    const enhancedCanvas = applyInkResilientEnhancement(canvas);
    const enhancedDataUrl = enhancedCanvas.toDataURL('image/jpeg', jpegQuality);

    return {
      enhancedDataUrl,
      originalDataUrl,
      width,
      height,
      isPdf: false,
    };
  } catch (err) {
    // Fallback aman bila format gambar tidak dapat didekode canvas browser (mis. format kamera khusus)
    if (typeof source === 'string' && source.startsWith('data:')) {
      return {
        enhancedDataUrl: source,
        originalDataUrl: source,
        width: 0,
        height: 0,
        isPdf: false,
      };
    }
    if (source instanceof Blob) {
      const rawUrl = await blobToDataUrl(source);
      return {
        enhancedDataUrl: rawUrl,
        originalDataUrl: rawUrl,
        width: 0,
        height: 0,
        isPdf: false,
      };
    }
    throw err;
  }
}

export async function buildCompactLjkSingleImageDataUrl(
  rawDataUrl: string,
  maxDimension = 1800,
  jpegQuality = 0.90
): Promise<string> {
  if (isPdfDataUrlOrFile(rawDataUrl)) return rawDataUrl;
  try {
    const { canvas } = await decodeUprightImageToCanvas(rawDataUrl, maxDimension);
    const enhanced = applyInkResilientEnhancement(canvas);
    return enhanced.toDataURL('image/jpeg', jpegQuality);
  } catch {
    return rawDataUrl;
  }
}

export async function resizeLjkReferenceDataUrl(
  rawDataUrl: string,
  maxDimension = 1280,
  jpegQuality = 0.80
): Promise<string> {
  if (isPdfDataUrlOrFile(rawDataUrl)) return rawDataUrl;
  try {
    const { canvas } = await decodeUprightImageToCanvas(rawDataUrl, maxDimension);
    return resizeCanvasForReference(canvas, maxDimension, Math.max(0.7, Math.min(0.92, jpegQuality)));
  } catch {
    return rawDataUrl;
  }
}
