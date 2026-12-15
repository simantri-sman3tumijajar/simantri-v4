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

// ROI Guide Box terstandar untuk ASAS (Grid 5 Kolom x 10 Baris, aspek ~3.35:1)
export const ASAS_DEFAULT_ROI: NormalizedRoi = {
  x: 0.03,
  y: 0.48,
  w: 0.94,
  h: 0.36,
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
  sharpness: number; // 0..100 normalized Laplacian + Sobel score
  motionDiff?: number; // frame-to-frame pixel stability diff
  isStable?: boolean;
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

export const ROI_SAFETY_PADDING_RATIO = 0.09; // 9% safety padding (8%-10%) around ROI frame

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

  // Safety Padding 8%-10% di sekeliling bingkai agar Kolom 1..5 tidak terpotong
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
 * Real-Time Brightness-Agnostic Image Clarity & Stability Sensor:
 * Mengukur ketajaman (kombinasi Laplacian + Sobel Edge Variance yang dinormalisasi terhadap kontras lokal)
 * dan stabilitas antar-frame (frame-to-frame motion diff) tanpa pernah memblokir kondisi gelap/terik.
 */
let _sensorCanvas: HTMLCanvasElement | null = null;
let _prevSensorGray: Float32Array | null = null;
let _prevSensorDimKey = '';

export function resetFrameStabilitySensor(): void {
  _prevSensorGray = null;
  _prevSensorDimKey = '';
}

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
  roi?: NormalizedRoi,
  roiElement?: HTMLElement | null
): FrameQualityMetrics {
  const vw = video?.videoWidth || 0;
  const vh = video?.videoHeight || 0;

  if (!validateVideoElementReady(video)) {
    resetFrameStabilitySensor();
    return {
      brightness: 120,
      sharpness: 0,
      motionDiff: 99,
      isStable: false,
      isLowLight: false,
      isBlurry: true,
      isReadyToCapture: false,
      lightWarning: null,
      focusLabel: 'Menunggu stream kamera...',
    };
  }

  let sx = 0;
  let sy = 0;
  let sw = vw;
  let sh = vh;

  if (roiElement) {
    const rect = computeCoverRoiCropRect(vw, vh, {
      videoElement: video,
      roiElement,
      viewportRoi: roi || ASAS_DEFAULT_ROI,
      safetyPaddingRatio: 0,
    });
    sx = rect.rawCropX;
    sy = rect.rawCropY;
    sw = rect.rawCropW;
    sh = rect.rawCropH;
  } else {
    const targetRoi = roi || { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
    sx = Math.max(0, Math.min(vw - 1, Math.floor(targetRoi.x * vw)));
    sy = Math.max(0, Math.min(vh - 1, Math.floor(targetRoi.y * vh)));
    sw = Math.max(1, Math.min(vw - sx, Math.floor(targetRoi.w * vw)));
    sh = Math.max(1, Math.min(vh - sy, Math.floor(targetRoi.h * vh)));
  }

  const sampleW = 200;
  const sampleH = Math.max(60, Math.min(200, Math.round((sh / Math.max(1, sw)) * sampleW)));

  if (!_sensorCanvas) {
    _sensorCanvas = document.createElement('canvas');
  }
  _sensorCanvas.width = sampleW;
  _sensorCanvas.height = sampleH;
  const ctx = _sensorCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      brightness: 128,
      sharpness: 60,
      motionDiff: 0,
      isStable: true,
      isLowLight: false,
      isBlurry: false,
      isReadyToCapture: true,
      lightWarning: null,
      focusLabel: 'Jelas — Membaca Otomatis...',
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

  // Kompensasi amplitudo tepi saat ruangan sangat gelap atau terik agar fokus tetap terdeteksi akurat
  const contrastGain = Math.max(0.9, Math.min(2.05, 132 / Math.max(36, Math.min(185, brightness))));

  // Hitung Laplacian + Sobel Edge Variance untuk ketajaman tepi bulatan/huruf LJK
  let lapSum = 0;
  let lapSqSum = 0;
  let sobelSum = 0;
  let sobelSqSum = 0;
  let count = 0;

  for (let y = 1; y < sampleH - 1; y++) {
    const rowOff = y * sampleW;
    for (let x = 1; x < sampleW - 1; x++) {
      const idx = rowOff + x;
      const tl = gray[idx - sampleW - 1];
      const tc = gray[idx - sampleW];
      const tr = gray[idx - sampleW + 1];
      const ml = gray[idx - 1];
      const mc = gray[idx];
      const mr = gray[idx + 1];
      const bl = gray[idx + sampleW - 1];
      const bc = gray[idx + sampleW];
      const br = gray[idx + sampleW + 1];

      const lap = (tc + bc + ml + mr - 4 * mc) * contrastGain;
      lapSum += lap;
      lapSqSum += lap * lap;

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const sobel = Math.sqrt(gx * gx + gy * gy) * 0.25 * contrastGain;
      sobelSum += sobel;
      sobelSqSum += sobel * sobel;
      count++;
    }
  }

  const meanLap = lapSum / Math.max(1, count);
  const lapVar = Math.max(0, lapSqSum / Math.max(1, count) - meanLap * meanLap);
  const meanSobel = sobelSum / Math.max(1, count);
  const sobelVar = Math.max(0, sobelSqSum / Math.max(1, count) - meanSobel * meanSobel);

  const combinedEdgeStd = Math.sqrt(lapVar) * 0.6 + Math.sqrt(sobelVar) * 0.4;
  const sharpness = Math.max(0, Math.min(100, Math.round((combinedEdgeStd / 21) * 100)));

  // Hitung frame-to-frame motion diff untuk kestabilan kamera (deteksi tangan goyang)
  const dimKey = `${sampleW}x${sampleH}`;
  let motionDiff = 99;
  let isStable = false;
  if (_prevSensorGray && _prevSensorDimKey === dimKey) {
    let diffSum = 0;
    // Subsample tiap 2 piksel untuk sangat ringan (<0.2ms)
    let diffCount = 0;
    for (let i = 0; i < len; i += 2) {
      diffSum += Math.abs(gray[i] - _prevSensorGray[i]);
      diffCount++;
    }
    motionDiff = Number((diffSum / Math.max(1, diffCount)).toFixed(2));
    isStable = motionDiff < 7.5;
  }
  _prevSensorGray = gray;
  _prevSensorDimKey = dimKey;

  const isLowLight = brightness < 72;
  const isBlurry = sharpness < 30;
  // BEBAS BATAS CAHAYA: tidak pernah memblokir gelap maupun terang!
  const isReadyToCapture = !isBlurry && isStable;

  return {
    brightness,
    sharpness,
    motionDiff,
    isStable,
    isLowLight,
    isBlurry,
    isReadyToCapture,
    lightWarning: isLowLight ? 'Cahaya redup (Flash opsional — tetap bisa dibaca)' : null,
    focusLabel: isReadyToCapture
      ? 'Jelas — Membaca Otomatis...'
      : isBlurry
        ? 'Buram — Posisikan LJK & Fokuskan Kamera'
        : 'Jelas — Tahan Stabil (~0.6 dtk)...',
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
 * Normalisasi Pencahayaan Adaptif Halus (Soft Tiled CLAHE + Adaptive Gamma):
 * - TANPA hard binarization dan TANPA memperkuat bintik fotokopi menjadi titik hitam palsu.
 * - Menyeimbangkan separuh kertas yang gelap/berbayang dengan sisi yang terang secara halus (grid 8x4).
 * - Penajaman berambang derau (noise-gated mild unsharp) menjaga tepi bulatan A-E & arsiran pensil tetap jernih.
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

  const totalPixels = w * h;
  let avgLum = 0;
  const step = Math.max(1, Math.floor(totalPixels / 12000));
  let sampleCount = 0;
  for (let i = 0; i < totalPixels; i += step) {
    const p = i * 4;
    avgLum += 0.299 * s[p] + 0.587 * s[p + 1] + 0.114 * s[p + 2];
    sampleCount++;
  }
  avgLum /= Math.max(1, sampleCount);

  // Soft Gamma Normalization global adaptif
  let gamma = 1.0;
  if (avgLum < 120 || forceGammaLift) {
    if (avgLum < 72) {
      gamma = 1.38;
    } else if (avgLum < 120) {
      gamma = 1.16 + ((120 - avgLum) / 48) * 0.22;
    } else {
      gamma = 1.22;
    }
  } else if (avgLum > 205) {
    // Saat kertas sangat terik/terang, sedikit padatkan midtone agar arsiran pensil tipis makin nyata
    gamma = 0.93;
  }

  const lut = new Uint8ClampedArray(256);
  const invGamma = 1 / gamma;
  for (let v = 0; v < 256; v++) {
    const norm = v / 255;
    let mapped = Math.abs(gamma - 1.0) > 0.01 ? 255 * Math.pow(norm, invGamma) : v;
    if (gamma > 1.01 && v > 208) {
      const blendOrig = (v - 208) / 47;
      mapped = mapped * (1 - blendOrig * 0.5) + v * (blendOrig * 0.5);
    }
    lut[v] = Math.max(0, Math.min(255, Math.round(mapped)));
  }

  // Bangun grid iluminasi lokal 8x4 (Soft Tiled Illumination Field) untuk atasi bayangan miring
  const gridCols = 8;
  const gridRows = 4;
  const tileMeans = new Float32Array(gridCols * gridRows);
  for (let gy = 0; gy < gridRows; gy++) {
    const y0 = Math.floor((gy / gridRows) * h);
    const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) / gridRows) * h));
    for (let gx = 0; gx < gridCols; gx++) {
      const x0 = Math.floor((gx / gridCols) * w);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) / gridCols) * w));
      let tSum = 0;
      let tCnt = 0;
      const stride = Math.max(2, Math.floor((x1 - x0) / 18));
      const yStride = Math.max(2, Math.floor((y1 - y0) / 12));
      for (let yy = y0; yy < y1; yy += yStride) {
        for (let xx = x0; xx < x1; xx += stride) {
          const p = (yy * w + xx) * 4;
          const lum = 0.299 * lut[s[p]] + 0.587 * lut[s[p + 1]] + 0.114 * lut[s[p + 2]];
          tSum += lum;
          tCnt++;
        }
      }
      tileMeans[gy * gridCols + gx] = tCnt > 0 ? tSum / tCnt : avgLum;
    }
  }

  // Haluskan grid tileMeans agar transisi antar zona bebas artefak blok
  const smoothTiles = new Float32Array(gridCols * gridRows);
  for (let gy = 0; gy < gridRows; gy++) {
    for (let gx = 0; gx < gridCols; gx++) {
      let acc = 0;
      let cnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ny = Math.max(0, Math.min(gridRows - 1, gy + dy));
          const nx = Math.max(0, Math.min(gridCols - 1, gx + dx));
          acc += tileMeans[ny * gridCols + nx];
          cnt++;
        }
      }
      smoothTiles[gy * gridCols + gx] = acc / cnt;
    }
  }

  const targetPaperLum = Math.max(135, Math.min(185, avgLum * 1.05));
  const lumArr = new Float32Array(totalPixels);

  for (let y = 0; y < h; y++) {
    const fy = (y / Math.max(1, h)) * (gridRows - 1);
    const gy0 = Math.floor(fy);
    const gy1 = Math.min(gridRows - 1, gy0 + 1);
    const ty = fy - gy0;

    for (let x = 0; x < w; x++) {
      const fx = (x / Math.max(1, w)) * (gridCols - 1);
      const gx0 = Math.floor(fx);
      const gx1 = Math.min(gridCols - 1, gx0 + 1);
      const tx = fx - gx0;

      const m00 = smoothTiles[gy0 * gridCols + gx0];
      const m10 = smoothTiles[gy0 * gridCols + gx1];
      const m01 = smoothTiles[gy1 * gridCols + gx0];
      const m11 = smoothTiles[gy1 * gridCols + gx1];
      const localMean =
        (m00 * (1 - tx) + m10 * tx) * (1 - ty) + (m01 * (1 - tx) + m11 * tx) * ty;

      // Faktor koreksi iluminasi super lembut (34% blend, terklip ketat agar bintik tidak menguat)
      const rawRatio = targetPaperLum / Math.max(42, localMean);
      const clampedRatio = Math.max(0.84, Math.min(1.26, rawRatio));
      const factor = 1 + (clampedRatio - 1) * 0.34;

      const idx = y * w + x;
      const p = idx * 4;
      const baseR = lut[s[p]];
      const baseG = lut[s[p + 1]];
      const baseB = lut[s[p + 2]];

      const adjR = Math.max(0, Math.min(255, Math.round(baseR * factor)));
      const adjG = Math.max(0, Math.min(255, Math.round(baseG * factor)));
      const adjB = Math.max(0, Math.min(255, Math.round(baseB * factor)));

      d[p] = adjR;
      d[p + 1] = adjG;
      d[p + 2] = adjB;
      d[p + 3] = 255;
      lumArr[idx] = 0.299 * adjR + 0.587 * adjG + 0.114 * adjB;
    }
  }

  // Noise-gated mild sharpening: hanya menajamkan tepi nyata (> 3 luma), biarkan tekstur kertas/bintik tenang
  const sharpAmount = mode === 'ASAS' ? 0.14 : 0.15;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const p = idx * 4;
      const blurNeighbor =
        (lumArr[idx - w] + lumArr[idx + w] + lumArr[idx - 1] + lumArr[idx + 1]) * 0.25;
      const diff = lumArr[idx] - blurNeighbor;
      if (Math.abs(diff) <= 3.0) continue;
      const delta = Math.max(-14, Math.min(14, diff * sharpAmount));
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
  return enhanced.toDataURL('image/jpeg', 0.94);
}

/**
 * Auto-Zoom Slice Fallback Slicer:
 * Memotong gambar ROI 5x10 secara horizontal menjadi 2 bagian resolusi penuh yang tumpang tindih:
 * - leftSliceBase64: Kolom 1-3 (nomor 1-30) -> x = 0..64% lebar
 * - rightSliceBase64: Kolom 3-5 (nomor 21-50) -> x = 36%..100% lebar
 */
export async function createHorizontalOverlapSlices(
  imageBase64: string
): Promise<{ leftSliceBase64: string; rightSliceBase64: string }> {
  const img = await loadImageElement(imageBase64);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH || srcW < 100 || srcH < 60) {
    return { leftSliceBase64: imageBase64, rightSliceBase64: imageBase64 };
  }

  const renderSlice = (sx: number, sw: number): string => {
    const targetMaxW = 1800;
    const scale = sw < 1400 ? Math.min(1.5, targetMaxW / sw) : Math.min(1, targetMaxW / sw);
    const outW = Math.max(1, Math.round(sw * scale));
    const outH = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return imageBase64;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, 0, sw, srcH, 0, 0, outW, outH);
    return canvas.toDataURL('image/jpeg', 0.94);
  };

  const leftW = Math.max(64, Math.round(srcW * 0.64));
  const rightStartX = Math.max(0, Math.round(srcW * 0.36));
  const rightW = Math.max(64, srcW - rightStartX);

  return {
    leftSliceBase64: renderSlice(0, leftW),
    rightSliceBase64: renderSlice(rightStartX, rightW),
  };
}

/**
 * Evaluasi metrik kualitas dari canvas yang sudah di-crop
 */
function evaluateCanvasMetrics(canvas: HTMLCanvasElement, mode: VisionScanMode): FrameQualityMetrics {
  const sampleW = 200;
  const sampleH = Math.max(60, Math.min(200, Math.round((canvas.height / Math.max(1, canvas.width)) * sampleW)));
  const c = document.createElement('canvas');
  c.width = sampleW;
  c.height = sampleH;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      brightness: 140,
      sharpness: 65,
      isStable: true,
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
  const contrastGain = Math.max(0.9, Math.min(2.05, 132 / Math.max(36, Math.min(185, brightness))));
  let lapSum = 0;
  let lapSqSum = 0;
  let count = 0;
  for (let y = 1; y < sampleH - 1; y++) {
    const row = y * sampleW;
    for (let x = 1; x < sampleW - 1; x++) {
      const idx = row + x;
      const lap = (gray[idx - sampleW] + gray[idx + sampleW] + gray[idx - 1] + gray[idx + 1] - 4 * gray[idx]) * contrastGain;
      lapSum += lap;
      lapSqSum += lap * lap;
      count++;
    }
  }
  const meanLap = lapSum / Math.max(1, count);
  const variance = lapSqSum / Math.max(1, count) - meanLap * meanLap;
  const sharpness = Math.max(0, Math.min(100, Math.round((Math.sqrt(Math.max(0, variance)) / 22) * 100)));
  const isLowLight = brightness < 72;
  const isBlurry = sharpness < 30;

  return {
    brightness,
    sharpness,
    isStable: true,
    isLowLight,
    isBlurry,
    isReadyToCapture: !isBlurry,
    lightWarning: isLowLight ? 'Cahaya redup (opsional Flash)' : null,
    focusLabel: isBlurry ? 'Gambar Agak Buram' : 'Fokus Tajam / Siap Pindai',
  };
}

/**
 * Pipeline Pemrosesan Gambar Utama:
 * 1. Smart ROI Cropping (untuk ASAS memotong Area Blok 5x10 LJK dengan safety padding 8%-10%)
 * 2. Resize ke resolusi tinggi wajib (maxDimension 2048px, tidak pernah dikompres < 1600px bila sumber memadai)
 * 3. Menghasilkan citra Asli (cropped), Teroptimasi (Soft Tiled CLAHE / Gamma) di JPEG 0.94 + fullFrameBase64
 */
export async function processVisionCapture(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement | File | Blob | string,
  options: {
    mode: VisionScanMode;
    roi?: NormalizedRoi;
    roiElement?: HTMLElement | null;
    applyRoiCrop?: boolean;
    safetyPaddingRatio?: number;
    maxDimension?: number; // Default 2048px
    jpegQuality?: number; // Default 0.94
    digitalZoom?: number; // Extra software zoom around center of ROI (default 1)
  }
): Promise<ProcessedVisionCapture> {
  const {
    mode,
    roi,
    roiElement = null,
    applyRoiCrop = true,
    safetyPaddingRatio = ROI_SAFETY_PADDING_RATIO,
    maxDimension = 2048,
    jpegQuality = 0.94,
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

  // VERSI 1: Hitung kotak ROI presisi (object-fit: cover + getBoundingClientRect + safety padding 8%-10%)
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

  // Untuk ASAS 25 bulatan horizontal: jangan kompres lebar hasil di bawah 1600px (ekspor hingga 2048px; upscale lembut jika crop kamera 720p/1080p)
  let scale = 1;
  if (mode === 'ASAS' && cropW < 1600 && cropW >= 640) {
    scale = Math.min(1.6, 1600 / cropW);
  }
  const scaledW = cropW * scale;
  const scaledH = cropH * scale;
  const longestScaled = Math.max(scaledW, scaledH);
  if (longestScaled > clampedMax) {
    scale = clampedMax / Math.max(cropW, cropH);
  }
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

  console.debug('[Vision Preprocessor] Dual Capture & 5x10 ROI Crop:', {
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
  const maxAttempts = Math.max(1, Math.min(4, options?.maxAttempts ?? 3));
  const timeoutMs = options?.timeoutMs ?? 60000;
  let lastError: Error | null = null;

  const buildAttemptInit = (attempt: number): RequestInit => {
    if (attempt <= 1 || typeof init.body !== 'string') return init;
    try {
      const parsedBody = JSON.parse(init.body);
      if (parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)) {
        parsedBody.fastMode = true;
        parsedBody.preferredModel = 'gemini-3.5-flash-lite';
        if (attempt >= 3 && Array.isArray(parsedBody.originalImagesBase64)) {
          delete parsedBody.originalImagesBase64;
        }
        return { ...init, body: JSON.stringify(parsedBody) };
      }
    } catch {
      // ignore non-JSON body
    }
    return init;
  };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    options?.onAttemptChange?.(attempt, maxAttempts);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      const attemptInit = buildAttemptInit(attempt);
      console.debug(`[Vision Fetch] Attempt ${attempt}/${maxAttempts} -> ${url}`);
      const response = await fetch(url, {
        ...attemptInit,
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
            ? 'Server AI Vision sedang padat/antrean tinggi (HTTP ' + response.status + '). Silakan ulangi sesaat lagi.'
            : `Server merespons status ${response.status}.`);
        const isTransient = response.status >= 500 || response.status === 429 || response.status === 408;
        if (isTransient && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 850 * attempt));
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
          ? 'Waktu pemindaian AI Vision habis (timeout). Mencoba ulang dengan mode cepat...'
          : err?.message || 'Gagal menghubungi server AI Vision.'
      );
      console.debug(`[Vision Fetch] Gagal pada attempt ${attempt}:`, friendlyErr.message);
      lastError = friendlyErr;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 850 * attempt));
        continue;
      }
      throw friendlyErr;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw lastError || new Error('Gagal memproses pemindaian dengan AI Vision.');
}
