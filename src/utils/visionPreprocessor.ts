/**
 * Client-Side Smart Vision Pre-Processor & Real-Time Quality Sensor
 * Mendukung Smart ROI Cropping (ASAS Area Bawah LJK & ASTS Dokumen A4/F4),
 * Adaptive Lighting & Contrast Enhancement, serta Real-Time Brightness + Blur Detection.
 */

export type VisionScanMode = 'ASAS' | 'ASTS';

export interface NormalizedRoi {
  x: number; // 0..1 from left
  y: number; // 0..1 from top
  w: number; // 0..1 width
  h: number; // 0..1 height
}

// ROI Guide Box terstandar untuk ASAS (Area Bawah LJK Blok Jawaban A-E)
export const ASAS_DEFAULT_ROI: NormalizedRoi = {
  x: 0.04,
  y: 0.44,
  w: 0.92,
  h: 0.50,
};

// ROI Guide Box terstandar untuk ASTS (Lembar Esai Proporsional A4/F4)
export const ASTS_DEFAULT_ROI: NormalizedRoi = {
  x: 0.05,
  y: 0.04,
  w: 0.90,
  h: 0.92,
};

export interface FrameQualityMetrics {
  brightness: number; // 0..255
  sharpness: number; // 0..100 normalized edge/Laplacian score
  isLowLight: boolean;
  isBlurry: boolean;
  isReadyToCapture: boolean;
  lightWarning: string | null;
  focusLabel: string;
}

export interface ProcessedVisionCapture {
  originalDataUrl: string;
  optimizedDataUrl: string;
  roiImageBase64: string;
  fullFrameBase64: string;
  width: number;
  height: number;
  metrics: FrameQualityMetrics;
  mode: VisionScanMode;
}

export const ROI_SAFETY_PADDING_RATIO = 0.135; // 13.5% safety padding on every side

/**
 * Hitung kotak crop piksel sumber secara presisi dengan memperhitungkan CSS `object-fit: cover`
 * (atau `contain`), rasio `videoRatio` vs `displayRatio`, serta koordinat `getBoundingClientRect()`.
 */
export function computeCoverRoiCropRect(
  sourceWidth: number,
  sourceHeight: number,
  options: {
    videoElement?: HTMLVideoElement | null;
    roiElement?: HTMLElement | null;
    viewportRoi?: NormalizedRoi;
    safetyPaddingRatio?: number;
    digitalZoom?: number;
  } = {}
): {
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
  rawCropX: number;
  rawCropY: number;
  rawCropW: number;
  rawCropH: number;
} {
  const {
    videoElement,
    roiElement,
    viewportRoi = ASAS_DEFAULT_ROI,
    safetyPaddingRatio = ROI_SAFETY_PADDING_RATIO,
    digitalZoom = 1,
  } = options;

  let rawCropX = Math.floor(viewportRoi.x * sourceWidth);
  let rawCropY = Math.floor(viewportRoi.y * sourceHeight);
  let rawCropW = Math.floor(viewportRoi.w * sourceWidth);
  let rawCropH = Math.floor(viewportRoi.h * sourceHeight);

  if (videoElement) {
    const videoRect = videoElement.getBoundingClientRect();
    const displayW = videoRect.width || videoElement.clientWidth || sourceWidth;
    const displayH = videoRect.height || videoElement.clientHeight || sourceHeight;
    const videoRatio = sourceWidth / Math.max(1, sourceHeight);
    const displayRatio = displayW / Math.max(1, displayH);

    const computedFit =
      typeof window !== 'undefined'
        ? window.getComputedStyle(videoElement).objectFit || 'cover'
        : 'cover';
    const isCover = computedFit !== 'contain';

    // Skala piksel render dibanding piksel asli video
    const scale = isCover
      ? videoRatio > displayRatio
        ? displayH / Math.max(1, sourceHeight)
        : displayW / Math.max(1, sourceWidth)
      : Math.min(displayW / Math.max(1, sourceWidth), displayH / Math.max(1, sourceHeight));

    const renderedSrcW = sourceWidth * scale;
    const renderedSrcH = sourceHeight * scale;
    const offsetX = (displayW - renderedSrcW) / 2;
    const offsetY = (displayH - renderedSrcH) / 2;

    if (roiElement) {
      const roiRect = roiElement.getBoundingClientRect();
      if (roiRect.width > 10 && roiRect.height > 10 && videoRect.width > 10 && videoRect.height > 10) {
        const relLeft = roiRect.left - videoRect.left;
        const relTop = roiRect.top - videoRect.top;
        rawCropX = Math.floor((relLeft - offsetX) / Math.max(0.0001, scale));
        rawCropY = Math.floor((relTop - offsetY) / Math.max(0.0001, scale));
        rawCropW = Math.floor(roiRect.width / Math.max(0.0001, scale));
        rawCropH = Math.floor(roiRect.height / Math.max(0.0001, scale));
      }
    } else {
      // Fallback via container/display normalized coordinates when roiElement is omitted
      const relLeft = viewportRoi.x * displayW;
      const relTop = viewportRoi.y * displayH;
      const relW = viewportRoi.w * displayW;
      const relH = viewportRoi.h * displayH;
      rawCropX = Math.floor((relLeft - offsetX) / Math.max(0.0001, scale));
      rawCropY = Math.floor((relTop - offsetY) / Math.max(0.0001, scale));
      rawCropW = Math.floor(relW / Math.max(0.0001, scale));
      rawCropH = Math.floor(relH / Math.max(0.0001, scale));
    }
  }

  // Clamp raw ROI inside video pixel boundaries
  rawCropX = Math.max(0, Math.min(sourceWidth - 1, rawCropX));
  rawCropY = Math.max(0, Math.min(sourceHeight - 1, rawCropY));
  rawCropW = Math.max(32, Math.min(sourceWidth - rawCropX, rawCropW));
  rawCropH = Math.max(32, Math.min(sourceHeight - rawCropY, rawCropH));

  // Optional software digital zoom around ROI center when CSS scale wasn't already reflected in videoRect
  if (digitalZoom > 1.01 && !roiElement) {
    const zoomedW = Math.max(32, Math.round(rawCropW / digitalZoom));
    const zoomedH = Math.max(32, Math.round(rawCropH / digitalZoom));
    rawCropX = Math.max(0, Math.min(sourceWidth - 1, rawCropX + Math.round((rawCropW - zoomedW) / 2)));
    rawCropY = Math.max(0, Math.min(sourceHeight - 1, rawCropY + Math.round((rawCropH - zoomedH) / 2)));
    rawCropW = Math.max(32, Math.min(sourceWidth - rawCropX, zoomedW));
    rawCropH = Math.max(32, Math.min(sourceHeight - rawCropY, zoomedH));
  }

  // Safety Padding 12%-15% ke semua sisi agar tepi blok A-E dan nomor soal tidak terpotong
  const padRatio = Math.max(0, Math.min(0.25, safetyPaddingRatio));
  const padX = Math.round(rawCropW * padRatio);
  const padY = Math.round(rawCropH * padRatio);

  const cropX = Math.max(0, rawCropX - padX);
  const cropY = Math.max(0, rawCropY - padY);
  const maxRight = Math.min(sourceWidth, rawCropX + rawCropW + padX);
  const maxBottom = Math.min(sourceHeight, rawCropY + rawCropH + padY);
  const cropW = Math.max(32, maxRight - cropX);
  const cropH = Math.max(32, maxBottom - cropY);

  return {
    cropX,
    cropY,
    cropW,
    cropH,
    rawCropX,
    rawCropY,
    rawCropW,
    rawCropH,
  };
}

/**
 * Hitung koordinat piksel sumber saat video ditampilkan dengan mode `object-cover` atau `object-contain`
 */
export function mapViewportRoiToSourceRoi(
  sourceWidth: number,
  sourceHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  viewportRoi: NormalizedRoi,
  fitMode: 'cover' | 'contain' = 'cover'
): NormalizedRoi {
  if (!sourceWidth || !sourceHeight || !viewportWidth || !viewportHeight) {
    return viewportRoi;
  }

  if (fitMode === 'contain') {
    const scale = Math.min(viewportWidth / sourceWidth, viewportHeight / sourceHeight);
    const visW = (sourceWidth * scale) / viewportWidth;
    const visH = (sourceHeight * scale) / viewportHeight;
    const offX = (1 - visW) / 2;
    const offY = (1 - visH) / 2;
    const x = Math.max(0, Math.min(1, (viewportRoi.x - offX) / Math.max(0.01, visW)));
    const y = Math.max(0, Math.min(1, (viewportRoi.y - offY) / Math.max(0.01, visH)));
    const w = Math.max(0.05, Math.min(1 - x, viewportRoi.w / Math.max(0.01, visW)));
    const h = Math.max(0.05, Math.min(1 - y, viewportRoi.h / Math.max(0.01, visH)));
    return { x, y, w, h };
  }

  const srcRatio = sourceWidth / sourceHeight;
  const viewRatio = viewportWidth / viewportHeight;

  let visX = 0;
  let visY = 0;
  let visW = 1;
  let visH = 1;

  if (srcRatio > viewRatio) {
    visW = viewRatio / srcRatio;
    visX = (1 - visW) / 2;
  } else {
    visH = srcRatio / viewRatio;
    visY = (1 - visH) / 2;
  }

  const x = Math.max(0, Math.min(1, visX + viewportRoi.x * visW));
  const y = Math.max(0, Math.min(1, visY + viewportRoi.y * visH));
  const w = Math.max(0.05, Math.min(1 - x, viewportRoi.w * visW));
  const h = Math.max(0.05, Math.min(1 - y, viewportRoi.h * visH));

  return { x, y, w, h };
}

/**
 * Real-Time Image Quality Sensor:
 * Mengukur kecerahan rata-rata (Luminance) dan ketajaman (Laplacian edge variance)
 * langsung dari video frame aktif menggunakan canvas kecil untuk performa 60fps yang ringan.
 */
let _sensorCanvas: HTMLCanvasElement | null = null;

export function validateVideoElementReady(video: HTMLVideoElement | null | undefined): boolean {
  return Boolean(
    video &&
      video.readyState >= 2 &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
  );
}

export function extractPureBase64(dataUrl: string): string {
  const raw = String(dataUrl || '').trim();
  if (!raw) return '';
  const commaIdx = raw.indexOf(',');
  const payload = commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw;
  return payload.replace(/\s+/g, '');
}

export function validateJpegBase64DataUrl(dataUrl: string, minLength = 1000): boolean {
  const pure = extractBase64PayloadSafe(dataUrl);
  return pure.length > minLength;
}

function extractBase64PayloadSafe(dataUrl: string): string {
  return extractPureBase64(dataUrl);
}

export function analyzeVideoFrameQuality(
  video: HTMLVideoElement,
  roi?: NormalizedRoi
): FrameQualityMetrics {
  const vw = video?.videoWidth || 0;
  const vh = video?.videoHeight || 0;

  if (!validateVideoElementReady(video)) {
    return {
      brightness: 120,
      sharpness: 0,
      isLowLight: false,
      isBlurry: true,
      isReadyToCapture: false,
      lightWarning: null,
      focusLabel: 'Menunggu stream kamera...',
    };
  }

  const targetRoi = roi || { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
  const sx = Math.max(0, Math.min(vw - 1, Math.floor(targetRoi.x * vw)));
  const sy = Math.max(0, Math.min(vh - 1, Math.floor(targetRoi.y * vh)));
  const sw = Math.max(1, Math.min(vw - sx, Math.floor(targetRoi.w * vw)));
  const sh = Math.max(1, Math.min(vh - sy, Math.floor(targetRoi.h * vh)));

  const sampleW = 180;
  const sampleH = Math.max(80, Math.min(200, Math.round((sh / Math.max(1, sw)) * sampleW)));

  if (!_sensorCanvas) {
    _sensorCanvas = document.createElement('canvas');
  }
  _sensorCanvas.width = sampleW;
  _sensorCanvas.height = sampleH;
  const ctx = _sensorCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      brightness: 128,
      sharpness: 50,
      isLowLight: false,
      isBlurry: false,
      isReadyToCapture: true,
      lightWarning: null,
      focusLabel: 'Siap Pindai',
    };
  }

  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sampleW, sampleH);
  const { data } = ctx.getImageData(0, 0, sampleW, sampleH);
  const len = sampleW * sampleH;
  const gray = new Float32Array(len);

  let sumLum = 0;
  for (let i = 0; i < len; i++) {
    const p = i * 4;
    const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    gray[i] = lum;
    sumLum += lum;
  }

  const brightness = Math.round(sumLum / Math.max(1, len));

  // Hitung Laplacian variance pada piksel interior (deteksi ketajaman teks/bulatan LJK)
  let lapSum = 0;
  let lapSqSum = 0;
  let count = 0;
  for (let y = 1; y < sampleH - 1; y++) {
    const rowOff = y * sampleW;
    for (let x = 1; x < sampleW - 1; x++) {
      const idx = rowOff + x;
      const lap =
        gray[idx - sampleW] +
        gray[idx + sampleW] +
        gray[idx - 1] +
        gray[idx + 1] -
        4 * gray[idx];
      lapSum += lap;
      lapSqSum += lap * lap;
      count++;
    }
  }

  const meanLap = lapSum / Math.max(1, count);
  const variance = lapSqSum / Math.max(1, count) - meanLap * meanLap;

  // Normalisasi skor ketajaman 0..100 (kertas LJK/tulisan tajam umumnya variance > 130)
  const sharpness = Math.max(0, Math.min(100, Math.round((Math.sqrt(Math.max(0, variance)) / 24) * 100)));
  const isLowLight = brightness < 84;
  const isBlurry = sharpness < 32;
  const isReadyToCapture = !isBlurry && brightness >= 60;

  return {
    brightness,
    sharpness,
    isLowLight,
    isBlurry,
    isReadyToCapture,
    lightWarning: isLowLight ? 'Cahaya redup — aktifkan Flash' : null,
    focusLabel: isBlurry ? 'Gambar Buram — Tahan Stabil' : 'Fokus Bagus / Siap Pindai',
  };
}

function loadImageElement(src: string | File | Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let objectUrl: string | null = null;
    img.onload = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = (err) => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      reject(err);
    };
    if (typeof src === 'string') {
      img.src = src;
    } else {
      objectUrl = URL.createObjectURL(src);
      img.src = objectUrl;
    }
  });
}

/**
 * Pra-Pemrosesan Halus & Non-Destruktif (Anti Merusak Arsiran Pensil Tipis):
 * - TANPA hard binarization atau thresholding hitam-putih keras.
 * - Jika foto redup (avgLum < 110), angkat gamma/brightness lembut (gamma 1.25–1.40)
 *   dengan perlindungan highlight agar kertas terang tidak clipping putih polos.
 * - Terapkan penajaman ringan (mild unsharp masking) agar huruf A-E dan tepi bulatan tetap tajam.
 */
function applyAdaptiveDocumentEnhancement(
  canvas: HTMLCanvasElement,
  mode: VisionScanMode,
  forceGammaLift = false
): HTMLCanvasElement {
  const w = canvas.width;
  const h = canvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  const srcCtx = canvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx || !srcCtx) return canvas;

  const srcData = srcCtx.getImageData(0, 0, w, h);
  const dstData = outCtx.createImageData(w, h);
  const s = srcData.data;
  const d = dstData.data;

  // Hitung rata-rata kecerahan (luma) dari sampel piksel
  const totalPixels = w * h;
  let avgLum = 0;
  const step = Math.max(1, Math.floor(totalPixels / 10000));
  let sampleCount = 0;
  for (let i = 0; i < totalPixels; i += step) {
    const p = i * 4;
    avgLum += 0.299 * s[p] + 0.587 * s[p + 1] + 0.114 * s[p + 2];
    sampleCount++;
  }
  avgLum /= Math.max(1, sampleCount);

  // Hitung gamma adaptif lembut (1.25 - 1.40) hanya bila luma < 110 atau saat mode recovery Tahap 3
  let gamma = 1.0;
  if (avgLum < 110 || forceGammaLift) {
    if (avgLum < 75) {
      gamma = 1.4;
    } else if (avgLum < 110) {
      gamma = 1.25 + ((110 - avgLum) / 35) * 0.15;
    } else {
      gamma = 1.25;
    }
  }

  // Bangun Lookup Table (LUT) 0..255 untuk gamma + highlight roll-off yang sangat mulus
  const lut = new Uint8ClampedArray(256);
  const invGamma = 1 / gamma;
  for (let v = 0; v < 256; v++) {
    const norm = v / 255;
    let mapped = gamma > 1.01 ? 255 * Math.pow(norm, invGamma) : v;
    // Highlight protection: jangan biarkan area >225 langsung terpotong putih rata
    if (gamma > 1.01 && v > 210) {
      const blendOrig = (v - 210) / 45;
      mapped = mapped * (1 - blendOrig * 0.45) + v * (blendOrig * 0.45);
    }
    lut[v] = Math.max(0, Math.min(255, Math.round(mapped)));
  }

  const lumArr = new Float32Array(totalPixels);
  for (let i = 0; i < totalPixels; i++) {
    const p = i * 4;
    const adjR = lut[s[p]];
    const adjG = lut[s[p + 1]];
    const adjB = lut[s[p + 2]];

    d[p] = adjR;
    d[p + 1] = adjG;
    d[p + 2] = adjB;
    d[p + 3] = 255;

    lumArr[i] = 0.299 * adjR + 0.587 * adjG + 0.114 * adjB;
  }

  // Penajaman ringan (mild unsharp kernel) agar tepi huruf A-E dan goresan tipis tetap terbaca jelas
  const sharpAmount = mode === 'ASAS' ? 0.18 : 0.16;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const p = idx * 4;
      const blurNeighbor =
        (lumArr[idx - w] + lumArr[idx + w] + lumArr[idx - 1] + lumArr[idx + 1]) * 0.25;
      const delta = Math.max(-18, Math.min(18, (lumArr[idx] - blurNeighbor) * sharpAmount));
      d[p] = Math.max(0, Math.min(255, d[p] + delta));
      d[p + 1] = Math.max(0, Math.min(255, d[p + 1] + delta));
      d[p + 2] = Math.max(0, Math.min(255, d[p + 2] + delta));
    }
  }

  outCtx.putImageData(dstData, 0, 0);
  return out;
}

/**
 * Bangun versi gambar full-frame yang dicerahkan secara lembut untuk Tahap 3 (Dual-Image Super Teliti).
 */
export async function createEnhancedRecoveryImage(
  imageBase64: string,
  mode: VisionScanMode = 'ASAS'
): Promise<string> {
  const img = await loadImageElement(imageBase64);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) return imageBase64;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return imageBase64;

  ctx.drawImage(img, 0, 0, w, h);
  const enhanced = applyAdaptiveDocumentEnhancement(canvas, mode, true);
  return enhanced.toDataURL('image/jpeg', 0.93);
}

/**
 * Evaluasi metrik kualitas dari canvas yang sudah di-crop
 */
function evaluateCanvasMetrics(canvas: HTMLCanvasElement, mode: VisionScanMode): FrameQualityMetrics {
  const sampleW = 200;
  const sampleH = Math.max(80, Math.min(220, Math.round((canvas.height / Math.max(1, canvas.width)) * sampleW)));
  const c = document.createElement('canvas');
  c.width = sampleW;
  c.height = sampleH;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      brightness: 140,
      sharpness: 65,
      isLowLight: false,
      isBlurry: false,
      isReadyToCapture: true,
      lightWarning: null,
      focusLabel: mode === 'ASAS' ? 'LJK Siap Dipindai' : 'Lembar Esai Siap Dipindai',
    };
  }
  ctx.drawImage(canvas, 0, 0, sampleW, sampleH);
  const { data } = ctx.getImageData(0, 0, sampleW, sampleH);
  const len = sampleW * sampleH;
  const gray = new Float32Array(len);
  let sumLum = 0;
  for (let i = 0; i < len; i++) {
    const p = i * 4;
    const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    gray[i] = lum;
    sumLum += lum;
  }
  const brightness = Math.round(sumLum / Math.max(1, len));
  let lapSum = 0;
  let lapSqSum = 0;
  let count = 0;
  for (let y = 1; y < sampleH - 1; y++) {
    const row = y * sampleW;
    for (let x = 1; x < sampleW - 1; x++) {
      const idx = row + x;
      const lap = gray[idx - sampleW] + gray[idx + sampleW] + gray[idx - 1] + gray[idx + 1] - 4 * gray[idx];
      lapSum += lap;
      lapSqSum += lap * lap;
      count++;
    }
  }
  const meanLap = lapSum / Math.max(1, count);
  const variance = lapSqSum / Math.max(1, count) - meanLap * meanLap;
  const sharpness = Math.max(0, Math.min(100, Math.round((Math.sqrt(Math.max(0, variance)) / 24) * 100)));
  const isLowLight = brightness < 84;
  const isBlurry = sharpness < 32;

  return {
    brightness,
    sharpness,
    isLowLight,
    isBlurry,
    isReadyToCapture: !isBlurry,
    lightWarning: isLowLight ? 'Cahaya redup — gunakan Flash atau tambahkan penerangan' : null,
    focusLabel: isBlurry ? 'Gambar Agak Buram' : 'Fokus Tajam / Siap Pindai',
  };
}

/**
 * Pipeline Pemrosesan Gambar Utama:
 * 1. Smart ROI Cropping (untuk ASAS memotong hanya ke Area Bawah LJK; untuk ASTS memotong area kertas A4/F4)
 * 2. Resize ke resolusi optimal Vision (max 1800px, rentang 1600px–2048px)
 * 3. Menghasilkan citra Asli (cropped) + citra Teroptimasi (Adaptive Lighting & Contrast) di JPEG 0.93
 */
export async function processVisionCapture(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement | File | Blob | string,
  options: {
    mode: VisionScanMode;
    roi?: NormalizedRoi;
    roiElement?: HTMLElement | null;
    applyRoiCrop?: boolean;
    safetyPaddingRatio?: number;
    maxDimension?: number; // Default 1800px
    jpegQuality?: number; // Default 0.93
    digitalZoom?: number; // Extra software zoom around center of ROI (default 1)
  }
): Promise<ProcessedVisionCapture> {
  const {
    mode,
    roi,
    roiElement = null,
    applyRoiCrop = true,
    safetyPaddingRatio = ROI_SAFETY_PADDING_RATIO,
    maxDimension = 1800,
    jpegQuality = 0.93,
    digitalZoom = 1,
  } = options;

  let drawSource: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement;
  let videoEl: HTMLVideoElement | null = null;
  let srcW = 0;
  let srcH = 0;

  if (typeof source === 'string' || source instanceof Blob) {
    const img = await loadImageElement(source);
    drawSource = img;
    srcW = img.naturalWidth || img.width;
    srcH = img.naturalHeight || img.height;
  } else if (source instanceof HTMLVideoElement) {
    if (!validateVideoElementReady(source)) {
      throw new Error('Kamera sedang bersiap, tunggu 1 detik...');
    }
    videoEl = source;
    drawSource = source;
    srcW = source.videoWidth;
    srcH = source.videoHeight;
  } else if (source instanceof HTMLImageElement) {
    drawSource = source;
    srcW = source.naturalWidth || source.width;
    srcH = source.naturalHeight || source.height;
  } else {
    drawSource = source;
    srcW = source.width;
    srcH = source.height;
  }

  if (!srcW || !srcH || srcW < 16 || srcH < 16) {
    throw new Error('Resolusi gambar atau kamera belum tersedia.');
  }

  const clampedQuality = Math.max(0.92, Math.min(0.95, jpegQuality));
  const clampedMax = Math.max(1600, Math.min(2048, maxDimension));

  // VERSI 2: Simpan gambar full-frame utuh resolusi tinggi tanpa crop & tanpa filter berat
  const fullScale = Math.max(srcW, srcH) > clampedMax ? clampedMax / Math.max(srcW, srcH) : 1;
  const fullW = Math.max(1, Math.round(srcW * fullScale));
  const fullH = Math.max(1, Math.round(srcH * fullScale));
  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = fullW;
  fullCanvas.height = fullH;
  const fullCtx = fullCanvas.getContext('2d', { willReadFrequently: true });
  if (!fullCtx) {
    throw new Error('Gagal menginisialisasi konteks Canvas full-frame.');
  }
  fullCtx.imageSmoothingEnabled = true;
  fullCtx.imageSmoothingQuality = 'high';
  fullCtx.drawImage(drawSource, 0, 0, srcW, srcH, 0, 0, fullW, fullH);
  const fullFrameBase64 = fullCanvas.toDataURL('image/jpeg', clampedQuality);

  // VERSI 1: Hitung kotak ROI presisi (object-fit: cover + getBoundingClientRect + safety padding 13.5%)
  let cropX = 0;
  let cropY = 0;
  let cropW = srcW;
  let cropH = srcH;

  if (applyRoiCrop) {
    const activeRoi = roi || (mode === 'ASAS' ? ASAS_DEFAULT_ROI : ASTS_DEFAULT_ROI);
    const rect = computeCoverRoiCropRect(srcW, srcH, {
      videoElement: videoEl,
      roiElement,
      viewportRoi: activeRoi,
      safetyPaddingRatio,
      digitalZoom,
    });
    cropX = rect.cropX;
    cropY = rect.cropY;
    cropW = rect.cropW;
    cropH = rect.cropH;
  } else if (digitalZoom > 1.01) {
    const zoomedW = Math.max(32, Math.round(cropW / digitalZoom));
    const zoomedH = Math.max(32, Math.round(cropH / digitalZoom));
    cropX = Math.max(0, Math.min(srcW - 1, cropX + Math.round((cropW - zoomedW) / 2)));
    cropY = Math.max(0, Math.min(srcH - 1, cropY + Math.round((cropH - zoomedH) / 2)));
    cropW = Math.max(32, Math.min(srcW - cropX, zoomedW));
    cropH = Math.max(32, Math.min(srcH - cropY, zoomedH));
  }

  if (cropW < 32 || cropH < 32) {
    throw new Error('Area potongan gambar terlalu kecil atau resolusi kamera belum stabil. Coba potret ulang.');
  }

  const longestSide = Math.max(cropW, cropH);
  const scale = longestSide > clampedMax ? clampedMax / longestSide : 1;
  const outW = Math.max(1, Math.round(cropW * scale));
  const outH = Math.max(1, Math.round(cropH * scale));

  const croppedCanvas = document.createElement('canvas');
  croppedCanvas.width = outW;
  croppedCanvas.height = outH;
  const cropCtx = croppedCanvas.getContext('2d', { willReadFrequently: true });
  if (!cropCtx) {
    throw new Error('Gagal menginisialisasi konteks Canvas untuk pemrosesan gambar.');
  }

  cropCtx.imageSmoothingEnabled = true;
  cropCtx.imageSmoothingQuality = 'high';
  cropCtx.drawImage(drawSource, cropX, cropY, cropW, cropH, 0, 0, outW, outH);

  const originalDataUrl = croppedCanvas.toDataURL('image/jpeg', clampedQuality);
  const metrics = evaluateCanvasMetrics(croppedCanvas, mode);
  const enhancedCanvas = applyAdaptiveDocumentEnhancement(croppedCanvas, mode, false);
  const optimizedDataUrl = enhancedCanvas.toDataURL('image/jpeg', clampedQuality);

  const origBase64Len = extractPureBase64(originalDataUrl).length;
  const optBase64Len = extractPureBase64(optimizedDataUrl).length;
  const fullBase64Len = extractPureBase64(fullFrameBase64).length;

  console.debug('[Vision Preprocessor] Dual Capture & Cover ROI Crop:', {
    mode,
    sourceSize: `${srcW}x${srcH}`,
    cropRect: { cropX, cropY, cropW, cropH },
    outputSize: `${outW}x${outH}`,
    fullFrameSize: `${fullW}x${fullH}`,
    origBase64Len,
    optBase64Len,
    fullBase64Len,
  });

  if (origBase64Len <= 1000 || optBase64Len <= 1000 || fullBase64Len <= 1000) {
    throw new Error('Hasil tangkapan kamera kosong atau terlalu kecil. Tunggu kamera fokus lalu coba potret ulang.');
  }

  return {
    originalDataUrl,
    optimizedDataUrl,
    roiImageBase64: optimizedDataUrl,
    fullFrameBase64,
    width: outW,
    height: outH,
    metrics,
    mode,
  };
}

/**
 * Helper Retry Otomatis hingga 2 kali percobaan saat timeout/kendala jaringan ke endpoint Gemini Vision.
 */
export async function fetchWithVisionRetry<T = any>(
  url: string,
  init: RequestInit,
  options?: {
    maxAttempts?: number;
    timeoutMs?: number;
    onAttemptChange?: (attempt: number, maxAttempts: number) => void;
  }
): Promise<T> {
  const maxAttempts = Math.max(1, Math.min(3, options?.maxAttempts ?? 2));
  const timeoutMs = options?.timeoutMs ?? 65000;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    options?.onAttemptChange?.(attempt, maxAttempts);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      console.debug(`[Vision Fetch] Attempt ${attempt}/${maxAttempts} -> ${url}`);
      const response = await fetch(url, {
        ...init,
        signal: controller ? controller.signal : undefined,
      });

      const rawText = await response.text().catch(() => '');
      let data: any = null;
      if (rawText) {
        try {
          data = JSON.parse(rawText);
        } catch (parseErr) {
          console.debug('[Vision Fetch] Respons bukan JSON valid:', {
            status: response.status,
            rawSnippet: rawText.slice(0, 400),
            parseError: parseErr instanceof Error ? parseErr.message : String(parseErr),
          });
        }
      }

      console.debug(`[Vision Fetch] Status HTTP ${response.status} dari ${url}`, {
        ok: response.ok,
        hasData: Boolean(data),
        usedModel: data?.usedModel,
        success: data?.success,
      });

      if (!response.ok || !data?.success) {
        const msg =
          data?.message ||
          (response.status === 401 || response.status === 403
            ? 'Konfigurasi API Key Gemini tidak valid atau akses ditolak.'
            : response.status === 503 || response.status === 429
            ? 'Server AI Vision sedang sibuk (antrian kuota tinggi). Silakan ulangi sesaat lagi.'
            : `Server merespons status ${response.status}.`);
        const isTransient = response.status >= 500 || response.status === 429 || response.status === 408;
        if (isTransient && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 900 * attempt));
          lastError = new Error(msg);
          continue;
        }
        throw new Error(msg);
      }

      return data as T;
    } catch (err: any) {
      const isAbort = err?.name === 'AbortError';
      const friendlyErr = new Error(
        isAbort
          ? 'Waktu pemindaian AI Vision habis (timeout). Periksa koneksi internet Anda lalu coba ulang.'
          : err?.message || 'Gagal menghubungi server AI Vision.'
      );
      console.debug(`[Vision Fetch] Gagal pada attempt ${attempt}:`, friendlyErr.message);
      lastError = friendlyErr;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 900 * attempt));
        continue;
      }
      throw friendlyErr;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw lastError || new Error('Gagal memproses pemindaian dengan AI Vision.');
}
