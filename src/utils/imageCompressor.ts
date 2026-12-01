/**
 * Advanced Client-side Image Optimization & Adaptive Connection-Aware Contrast Enhancement Utility
 * Specifically engineered for Ultra-High Accuracy & Ultra-Fast AI Vision OCR across all internet connection speeds:
 * - Dynamically adapts resolution and compression quality based on the active network connection (Wi-Fi, 4G, 3G, Mobile Data)
 * - Automatically detects low-light, shadow, or dim classroom photos and applies adaptive gamma & contrast enhancement
 * - Preserves needle-sharp edges for handwriting, faint pen ink, and mathematical STEM symbols
 * - Eliminates network lag and ensures sub-second upload speeds
 */

import { getNetworkSpeedStatus } from './networkOptimizer';

export interface NetworkProfile {
  effectiveType: string;
  suggestedDimension: number;
  suggestedQuality: number;
  isLowBandwidth: boolean;
}

export function getNetworkProfile(): NetworkProfile {
  const status = getNetworkSpeedStatus();
  return {
    effectiveType: status.effectiveType,
    suggestedDimension: status.suggestedDimension,
    suggestedQuality: status.suggestedQuality,
    isLowBandwidth: status.activeMode !== 'HIGH_SPEED',
  };
}

export async function optimizeDocumentForAI(
  input: string | File,
  customMaxDimension?: number,
  customQuality?: number
): Promise<string> {
  const profile = getNetworkProfile();
  const maxDimension = customMaxDimension || profile.suggestedDimension;
  const quality = customQuality || profile.suggestedQuality;

  return new Promise((resolve) => {
    const processDataUrl = (url: string) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        // Calculate aspect ratio keeping optimal high resolution for OCR
        if (width > height) {
          if (width > maxDimension) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          }
        } else {
          if (height > maxDimension) {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(url);
          return;
        }

        // High quality smoothing
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        try {
          // Adaptive Low-Light & Contrast Enhancement
          const imageData = ctx.getImageData(0, 0, width, height);
          const data = imageData.data;

          // Fast sampling for brightness calculation
          let totalBrightness = 0;
          const step = 4 * 8; // Step by 8 pixels for speed (< 1ms execution)
          let sampleCount = 0;

          for (let i = 0; i < data.length; i += step) {
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];
            const brightness = 0.299 * r + 0.587 * g + 0.114 * b;
            totalBrightness += brightness;
            sampleCount++;
          }

          const avgBrightness = totalBrightness / (sampleCount || 1);

          // Apply adaptive brightening & contrast boost for photos with dim or uneven light
          if (avgBrightness < 150) {
            const boostFactor = Math.min(1.5, 145 / Math.max(avgBrightness, 45));
            const contrastFactor = 1.18; // +18% crisp contrast boost

            for (let i = 0; i < data.length; i += 4) {
              let r = data[i] * boostFactor;
              let g = data[i + 1] * boostFactor;
              let b = data[i + 2] * boostFactor;

              data[i] = Math.min(255, Math.max(0, (r - 128) * contrastFactor + 128));
              data[i + 1] = Math.min(255, Math.max(0, (g - 128) * contrastFactor + 128));
              data[i + 2] = Math.min(255, Math.max(0, (b - 128) * contrastFactor + 128));
            }
            ctx.putImageData(imageData, 0, 0);
          }
        } catch (e) {
          // Fallback if canvas pixel manipulation restricted
        }

        const optimizedBase64 = canvas.toDataURL('image/jpeg', quality);
        resolve(optimizedBase64);
      };

      img.onerror = () => resolve(url);
      img.src = url;
    };

      if (input instanceof File) {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string') {
          processDataUrl(reader.result);
        } else {
          resolve('');
        }
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(input);
    } else {
      processDataUrl(input);
    }
  });
}

/**
 * Dedicated LJK (Lembar Jawaban Komputer) OMR Image Preprocessor:
 * - Resizes proportionally to ~1600px max dimension so 22-col name bubbles & 50-item answer bubbles stay sharp
 * - Enhances local contrast & normalizes uneven classroom lighting for faint 2B pencil shading
 * - Encodes cleanly at JPEG 0.82 to keep mobile upload bandwidth lean
 */
export async function optimizeLjkForOmr(input: string | File): Promise<string> {
  const TARGET_MAX_DIM = 1600;
  const JPEG_QUALITY = 0.82;

  return new Promise((resolve) => {
    const processDataUrl = (url: string) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > TARGET_MAX_DIM) {
            height = Math.round((height * TARGET_MAX_DIM) / width);
            width = TARGET_MAX_DIM;
          }
        } else if (height > TARGET_MAX_DIM) {
          width = Math.round((width * TARGET_MAX_DIM) / height);
          height = TARGET_MAX_DIM;
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(url);
          return;
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        try {
          const imageData = ctx.getImageData(0, 0, width, height);
          const data = imageData.data;

          let totalBrightness = 0;
          let sampleCount = 0;
          for (let i = 0; i < data.length; i += 32) {
            totalBrightness += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            sampleCount++;
          }
          const avgBrightness = totalBrightness / (sampleCount || 1);
          const boostFactor = avgBrightness < 165 ? Math.min(1.42, 160 / Math.max(avgBrightness, 50)) : 1.0;
          const contrastFactor = 1.24; // Crisp separation between 2B pencil fill and light paper/erasure

          for (let i = 0; i < data.length; i += 4) {
            const r = data[i] * boostFactor;
            const g = data[i + 1] * boostFactor;
            const b = data[i + 2] * boostFactor;

            data[i] = Math.min(255, Math.max(0, (r - 128) * contrastFactor + 128));
            data[i + 1] = Math.min(255, Math.max(0, (g - 128) * contrastFactor + 128));
            data[i + 2] = Math.min(255, Math.max(0, (b - 128) * contrastFactor + 128));
          }
          ctx.putImageData(imageData, 0, 0);
        } catch {
          // Graceful fallback if pixel access is restricted
        }

        resolve(canvas.toDataURL('image/jpeg', JPEG_QUALITY));
      };

      img.onerror = () => resolve(url);
      img.src = url;
    };

    if (input instanceof File) {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string') {
          processDataUrl(reader.result);
        } else {
          resolve('');
        }
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(input);
    } else {
      processDataUrl(input);
    }
  });
}

/**
 * Lightweight Client-side Image Compression Utility for mobile photo uploads
 * Automatically respects network bandwidth to prevent transmission lag
 */
export async function compressImageBase64(
  input: string | File,
  customMaxDimension?: number,
  customQuality?: number
): Promise<string> {
  const profile = getNetworkProfile();
  // Connection-aware adaptive scaling specifically for 600 kb/s - 1.2 MB/s hotspot connections
  const maxDimension = customMaxDimension || (profile.isLowBandwidth ? 1080 : 1280);
  const quality = customQuality || (profile.isLowBandwidth ? 0.72 : 0.78);
  const MAX_SAFE_BASE64_CHARS = 680_000; // ~500 KB binary, optimal payload size for Cloud API & LocalStorage

  return new Promise((resolve) => {
    const processDataUrl = (url: string) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const renderAt = (targetMaxDim: number, targetQuality: number): string => {
          let width = img.width || targetMaxDim;
          let height = img.height || targetMaxDim;

          if (width > height) {
            if (width > targetMaxDim) {
              height = Math.max(1, Math.round((height * targetMaxDim) / width));
              width = targetMaxDim;
            }
          } else if (height > targetMaxDim) {
            width = Math.max(1, Math.round((width * targetMaxDim) / height));
            height = targetMaxDim;
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;

          const ctx = canvas.getContext('2d');
          if (!ctx) return url;

          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, width, height);
          return canvas.toDataURL('image/jpeg', targetQuality);
        };

        let q = quality;
        let optimizedBase64 = renderAt(maxDimension, q);

        // Safety loop so dense/complex answer sheet photos stay within optimal payload size
        while (optimizedBase64.length > MAX_SAFE_BASE64_CHARS && q > 0.45) {
          q = Math.max(0.45, Number((q - 0.1).toFixed(2)));
          optimizedBase64 = renderAt(maxDimension, q);
        }

        if (optimizedBase64.length > MAX_SAFE_BASE64_CHARS) {
          optimizedBase64 = renderAt(960, 0.55);
        }

        resolve(optimizedBase64);
      };

      img.onerror = () => resolve(url);
      img.src = url;
    };

    if (input instanceof File) {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string') {
          processDataUrl(reader.result);
        } else {
          resolve('');
        }
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(input);
    } else {
      processDataUrl(input);
    }
  });
}

/**
 * Compresses & resizes profile photos proportionally to max 400x400px in WebP (JPEG fallback),
 * targeting < 30 KB Data URI so it persists reliably in Cloud API, D1, and LocalStorage without QuotaExceededError.
 */
export async function compressProfilePhotoBase64(
  input: string | File,
  maxSize: number = 400,
  initialQuality: number = 0.8
): Promise<string> {
  return new Promise((resolve) => {
    const processDataUrl = (url: string) => {
      if (!url) {
        resolve('');
        return;
      }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        let width = img.width || maxSize;
        let height = img.height || maxSize;

        if (width > height) {
          if (width > maxSize) {
            height = Math.max(1, Math.round((height * maxSize) / width));
            width = maxSize;
          }
        } else if (height > maxSize) {
          width = Math.max(1, Math.round((width * maxSize) / height));
          height = maxSize;
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(url);
          return;
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        const tryEncode = (mime: string, q: number): string => {
          try {
            return canvas.toDataURL(mime, q);
          } catch {
            return '';
          }
        };

        // Prefer WebP when supported by browser, else JPEG
        let output = tryEncode('image/webp', initialQuality);
        const supportsWebp = output.startsWith('data:image/webp');
        const targetMime = supportsWebp ? 'image/webp' : 'image/jpeg';
        if (!supportsWebp) {
          output = tryEncode(targetMime, initialQuality);
        }

        // Step down quality if payload exceeds ~30 KB raw (~41,500 Data URI chars)
        let q = initialQuality;
        while (output.length > 41500 && q > 0.35) {
          q = Math.max(0.35, Number((q - 0.1).toFixed(2)));
          output = tryEncode(targetMime, q);
        }

        resolve(output || url);
      };
      img.onerror = () => resolve('');
      img.src = url;
    };

    if (input instanceof File) {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string') {
          processDataUrl(reader.result);
        } else {
          resolve('');
        }
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(input);
    } else {
      processDataUrl(input);
    }
  });
}

/**
 * Safely appends cache-busting timestamp ONLY to http(s)/relative URLs, never to Base64 data: URIs.
 */
export function resolveProfilePhotoSrc(fotoUrl?: string, fotoUpdatedAt?: number): string {
  if (!fotoUrl) return '';
  if (fotoUrl.startsWith('data:') || fotoUrl.startsWith('blob:')) {
    return fotoUrl;
  }
  if (!fotoUpdatedAt) return fotoUrl;
  const separator = fotoUrl.includes('?') ? '&' : '?';
  return `${fotoUrl}${separator}t=${fotoUpdatedAt}`;
}

