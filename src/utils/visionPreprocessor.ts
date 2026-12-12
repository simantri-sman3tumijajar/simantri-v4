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
  width: number;
  height: number;
  metrics: FrameQualityMetrics;
  mode: VisionScanMode;
}

/**
 * Hitung koordinat piksel sumber saat video ditampilkan dengan mode `object-cover`
 * di dalam viewport kontainer agar hasil ROI crop 100% presisi sesuai kotak panduan layar.
 */
export function mapViewportRoiToSourceRoi(
  sourceWidth: number,
  sourceHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  viewportRoi: NormalizedRoi,
  fitMode: 'cover' | 'contain' = 'contain'
): NormalizedRoi {
  if (!sourceWidth || !sourceHeight || !viewportWidth || !viewportHeight) {
    return viewportRoi;
  }

  if (fitMode === 'contain') {
    // Video ditampilkan utuh tanpa terpotong — koordinat overlay atas elemen video sama persis
    return {
      x: Math.max(0, Math.min(1, viewportRoi.x)),
      y: Math.max(0, Math.min(1, viewportRoi.y)),
      w: Math.max(0.05, Math.min(1 - viewportRoi.x, viewportRoi.w)),
      h: Math.max(0.05, Math.min(1 - viewportRoi.y, viewportRoi.h)),
    };
  }

  const srcRatio = sourceWidth / sourceHeight;
  const viewRatio = viewportWidth / viewportHeight;

  let visX = 0;
  let visY = 0;
  let visW = 1;
  let visH = 1;

  if (srcRatio > viewRatio) {
    // Source wider than viewport: left/right cropped in cover mode
    visW = viewRatio / srcRatio;
    visX = (1 - visW) / 2;
  } else {
    // Source taller than viewport: top/bottom cropped in cover mode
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
 * Adaptive Lighting Normalization + Gentle Contrast Boost + Edge Unsharp Kernel
 * Menghilangkan bayangan tangan/ruangan redup secara adaptif tanpa mengubah arsiran tipis
 * menjadi hitam pekat yang memicu false positive.
 */
function applyAdaptiveDocumentEnhancement(
  canvas: HTMLCanvasElement,
  mode: VisionScanMode
): HTMLCanvasElement {
  const w = canvas.width;
  const h = canvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  const srcCtx = canvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx || !srcCtx) return canvas;

  // 1. Estimasi peta pencahayaan lokal (illumination field) resolusi rendah
  const bgW = Math.max(16, Math.round(w / 24));
  const bgH = Math.max(16, Math.round(h / 24));
  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = bgW;
  smallCanvas.height = bgH;
  const smallCtx = smallCanvas.getContext('2d');
  if (!smallCtx) return canvas;

  smallCtx.imageSmoothingEnabled = true;
  smallCtx.imageSmoothingQuality = 'medium';
  smallCtx.drawImage(canvas, 0, 0, bgW, bgH);

  // Blur horizontal/vertical ringan via upscaling
  const bgCanvas = document.createElement('canvas');
  bgCanvas.width = w;
  bgCanvas.height = h;
  const bgCtx = bgCanvas.getContext('2d', { willReadFrequently: true });
  if (!bgCtx) return canvas;
  bgCtx.imageSmoothingEnabled = true;
  bgCtx.imageSmoothingQuality = 'high';
  bgCtx.drawImage(smallCanvas, 0, 0, w, h);

  const srcData = srcCtx.getImageData(0, 0, w, h);
  const bgData = bgCtx.getImageData(0, 0, w, h);
  const dstData = outCtx.createImageData(w, h);
  const s = srcData.data;
  const b = bgData.data;
  const d = dstData.data;

  // Hitung rata-rata pencahayaan untuk menyesuaikan kekuatan normalisasi
  let avgLum = 0;
  const totalPixels = w * h;
  const step = Math.max(1, Math.floor(totalPixels / 8000));
  let sampleCount = 0;
  for (let i = 0; i < totalPixels; i += step) {
    const p = i * 4;
    avgLum += 0.299 * s[p] + 0.587 * s[p + 1] + 0.114 * s[p + 2];
    sampleCount++;
  }
  avgLum /= Math.max(1, sampleCount);

  // Penguatan ekstra saat foto redup, namun tetap lembut saat sudah terang
  const illumBlend = avgLum < 105 ? 0.68 : 0.48;
  const contrastGain = mode === 'ASAS' ? 1.24 : 1.18;
  const targetPaperWhite = 236;

  // Buffer luminance untuk unsharp masking ringan
  const lumArr = new Float32Array(totalPixels);

  for (let i = 0; i < totalPixels; i++) {
    const p = i * 4;
    const r = s[p];
    const g = s[p + 1];
    const bl = s[p + 2];

    const bgR = Math.max(42, b[p]);
    const bgG = Math.max(42, b[p + 1]);
    const bgB = Math.max(42, b[p + 2]);

    // Shadow-flattened channel values
    const flatR = Math.min(255, (r / bgR) * targetPaperWhite);
    const flatG = Math.min(255, (g / bgG) * targetPaperWhite);
    const flatB = Math.min(255, (bl / bgB) * targetPaperWhite);

    const mixR = r * (1 - illumBlend) + flatR * illumBlend;
    const mixG = g * (1 - illumBlend) + flatG * illumBlend;
    const mixB = bl * (1 - illumBlend) + flatB * illumBlend;

    // Gentle S-curve / contrast stretch centered near mid-high gray so thin pencil marks remain visible
    const adjR = Math.max(0, Math.min(255, (mixR - 142) * contrastGain + 148));
    const adjG = Math.max(0, Math.min(255, (mixG - 142) * contrastGain + 148));
    const adjB = Math.max(0, Math.min(255, (mixB - 142) * contrastGain + 148));

    d[p] = adjR;
    d[p + 1] = adjG;
    d[p + 2] = adjB;
    d[p + 3] = 255;

    lumArr[i] = 0.299 * adjR + 0.587 * adjG + 0.114 * adjB;
  }

  // Subtle unsharp sharpening kernel (amount 0.24) untuk memperjelas tepi huruf & arsiran
  const sharpAmount = mode === 'ASAS' ? 0.25 : 0.22;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const p = idx * 4;
      const blurNeighbor =
        (lumArr[idx - w] + lumArr[idx + w] + lumArr[idx - 1] + lumArr[idx + 1]) * 0.25;
      const delta = (lumArr[idx] - blurNeighbor) * sharpAmount;
      d[p] = Math.max(0, Math.min(255, d[p] + delta));
      d[p + 1] = Math.max(0, Math.min(255, d[p + 1] + delta));
      d[p + 2] = Math.max(0, Math.min(255, d[p + 2] + delta));
    }
  }

  outCtx.putImageData(dstData, 0, 0);
  return out;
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
    applyRoiCrop?: boolean;
    maxDimension?: number; // Default 1800px (1600px - 2048px)
    jpegQuality?: number; // Default 0.93 (0.92 - 0.95)
    digitalZoom?: number; // Extra software zoom around center of ROI (default 1)
  }
): Promise<ProcessedVisionCapture> {
  const {
    mode,
    roi,
    applyRoiCrop = true,
    maxDimension = 1800,
    jpegQuality = 0.93,
    digitalZoom = 1,
  } = options;

  let drawSource: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement;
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

  // Hitung kotak ROI dengan penjepitan batas aman agar tidak pernah menghasilkan 0x0
  let cropX = 0;
  let cropY = 0;
  let cropW = srcW;
  let cropH = srcH;

  if (applyRoiCrop) {
    const activeRoi = roi || (mode === 'ASAS' ? ASAS_DEFAULT_ROI : ASTS_DEFAULT_ROI);
    cropX = Math.max(0, Math.min(srcW - 1, Math.floor(activeRoi.x * srcW)));
    cropY = Math.max(0, Math.min(srcH - 1, Math.floor(activeRoi.y * srcH)));
    cropW = Math.max(1, Math.min(srcW - cropX, Math.floor(activeRoi.w * srcW)));
    cropH = Math.max(1, Math.min(srcH - cropY, Math.floor(activeRoi.h * srcH)));
  }

  // Terapkan software digital zoom jika kamera tidak mendukung hardware zoom
  if (digitalZoom > 1.01) {
    const zoomedW = Math.max(32, Math.round(cropW / digitalZoom));
    const zoomedH = Math.max(32, Math.round(cropH / digitalZoom));
    cropX = Math.max(0, Math.min(srcW - 1, cropX + Math.round((cropW - zoomedW) / 2)));
    cropY = Math.max(0, Math.min(srcH - 1, cropY + Math.round((cropH - zoomedH) / 2)));
    cropW = Math.max(1, Math.min(srcW - cropX, zoomedW));
    cropH = Math.max(1, Math.min(srcH - cropY, zoomedH));
  }

  if (cropW < 32 || cropH < 32) {
    throw new Error('Area potongan gambar terlalu kecil atau resolusi kamera belum stabil. Coba potret ulang.');
  }

  // Hitung dimensi output HD (1600px - 2048px tanpa upscaling berlebihan)
  const clampedMax = Math.max(1600, Math.min(2048, maxDimension));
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

  const clampedQuality = Math.max(0.92, Math.min(0.95, jpegQuality));
  const originalDataUrl = croppedCanvas.toDataURL('image/jpeg', clampedQuality);
  const metrics = evaluateCanvasMetrics(croppedCanvas, mode);
  const enhancedCanvas = applyAdaptiveDocumentEnhancement(croppedCanvas, mode);
  const optimizedDataUrl = enhancedCanvas.toDataURL('image/jpeg', clampedQuality);

  const origBase64Len = extractPureBase64(originalDataUrl).length;
  const optBase64Len = extractPureBase64(optimizedDataUrl).length;

  console.debug('[Vision Preprocessor] Capture & ROI Crop:', {
    mode,
    sourceSize: `${srcW}x${srcH}`,
    cropRect: { cropX, cropY, cropW, cropH },
    outputSize: `${outW}x${outH}`,
    origBase64Len,
    optBase64Len,
  });

  if (origBase64Len <= 1000 || optBase64Len <= 1000) {
    throw new Error('Hasil tangkapan kamera kosong atau terlalu kecil. Tunggu kamera fokus lalu coba potret ulang.');
  }

  return {
    originalDataUrl,
    optimizedDataUrl,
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
