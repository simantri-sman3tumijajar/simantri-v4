/**
 * Client-Side Pre-Processor LJK ASAS Full-Page:
 * 1. Normalisasi orientasi foto kamera HP (EXIF upright via createImageBitmap)
 * 2. Rescaling resolusi tinggi (1600px–2048px pada sisi terpanjang) agar grid 21x26 & 5x10 tajam
 * 3. Ink-Resilient Adaptive Contrast: meredam tinta cetak LJK (merah/biru/hijau/oranye/ungu)
 *    sambil menonjolkan arsiran grafit pensil 2B & tinta hitam secara netral di bawah bayangan/redup.
 */

export interface PreprocessedLjkAsasPhoto {
  enhancedDataUrl: string;
  originalDataUrl: string;
  width: number;
  height: number;
}

async function decodeUprightImageToCanvas(
  source: File | Blob | string,
  maxDimension: number
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const clampedMax = Math.max(1600, Math.min(2048, maxDimension));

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
            : longest < 1600 && longest >= 800
            ? Math.min(1.4, 1600 / longest)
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
  const longest = Math.max(srcW, srcH);
  const scale =
    longest > clampedMax
      ? clampedMax / longest
      : longest < 1600 && longest >= 800
      ? Math.min(1.4, 1600 / longest)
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
          const lum = 0.299 * s[p] + 0.587 * s[p + 1] + 0.114 * s[p + 2];
          sum += lum;
          cnt++;
        }
      }
      const mean = cnt > 0 ? sum / cnt : 160;
      tileMeans[gy * gxCount + gx] = mean;
      globalSum += mean;
      globalCnt++;
    }
  }

  const avgLum = globalCnt > 0 ? globalSum / globalCnt : 160;
  const targetPaper = Math.max(150, Math.min(198, avgLum * 1.08));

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
      const factor = 1 + (Math.max(0.84, Math.min(1.28, rawGain)) - 1) * 0.36;

      const p = (y * w + x) * 4;
      const r = s[p];
      const g = s[p + 1];
      const b = s[p + 2];

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC - minC;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      let outLum = lum * factor;
      if (chroma > 28 && lum > 72) {
        outLum = Math.min(255, outLum + Math.min(34, (chroma - 28) * 0.42));
      } else if (lum < 125 && chroma < 24) {
        outLum = Math.max(0, outLum * 0.9);
      }

      const gray = Math.max(0, Math.min(255, Math.round(outLum)));
      const blendColor = 0.25;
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
  const maxDimension = options.maxDimension ?? 1920;
  const jpegQuality = Math.max(0.88, Math.min(0.95, options.jpegQuality ?? 0.93));

  const { canvas, width, height } = await decodeUprightImageToCanvas(source, maxDimension);
  const originalDataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
  const enhancedCanvas = applyInkResilientEnhancement(canvas);
  const enhancedDataUrl = enhancedCanvas.toDataURL('image/jpeg', jpegQuality);

  return {
    enhancedDataUrl,
    originalDataUrl,
    width,
    height,
  };
}
