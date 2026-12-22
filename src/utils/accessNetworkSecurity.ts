import { CbtDeviceFingerprint, CbtGeofenceConfig } from '../types/cbtSecurity';
import { safeParseJsonResponse } from './safeJson';

/**
 * 1. Geofencing: Haversine Formula untuk mengukur jarak fisik siswa ke sekolah
 */
export function calculateHaversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371e3; // Radius bumi dalam meter
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(R * c);
}

let lastKnownGeoSample: { lat: number; lon: number; ts: number } | null = null;

function detectMockLocationAnomalies(pos: GeolocationPosition): string | null {
  try {
    const { accuracy, latitude, longitude } = pos.coords;
    if (typeof accuracy === 'number' && accuracy === 0) {
      return 'Indikasi Fake GPS / Mock Location (akurasi koordinat bernilai 0 m tidak wajar).';
    }
    const now = pos.timestamp || Date.now();
    if (lastKnownGeoSample) {
      const dtSec = (now - lastKnownGeoSample.ts) / 1000;
      if (dtSec > 0.5 && dtSec < 30) {
        const jumpMeters = calculateHaversineDistanceMeters(
          lastKnownGeoSample.lat,
          lastKnownGeoSample.lon,
          latitude,
          longitude
        );
        if (jumpMeters / dtSec > 120) {
          return `Anomali loncatan lokasi GPS ekstrem (${jumpMeters}m dalam ${Math.round(dtSec)}s - indikasi Spoofer).`;
        }
      }
    }
    lastKnownGeoSample = { lat: latitude, lon: longitude, ts: now };
  } catch {}
  return null;
}

export async function verifyStudentGeofence(
  config: CbtGeofenceConfig
): Promise<{ allowed: boolean; distanceMeters: number; message: string; isMockSuspected?: boolean }> {
  if (!config.enabled) {
    return { allowed: true, distanceMeters: 0, message: 'Geofencing dinonaktifkan.' };
  }

  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve({
        allowed: false,
        distanceMeters: -1,
        message: 'Browser tidak mendukung Geolocation API atau izin lokasi dimatikan.',
      });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const mockReason = detectMockLocationAnomalies(pos);
        if (mockReason) {
          resolve({
            allowed: false,
            distanceMeters: -1,
            isMockSuspected: true,
            message: mockReason,
          });
          return;
        }

        const dist = calculateHaversineDistanceMeters(
          pos.coords.latitude,
          pos.coords.longitude,
          config.schoolLatitude,
          config.schoolLongitude
        );

        if (dist <= config.maxRadiusMeters) {
          resolve({
            allowed: true,
            distanceMeters: dist,
            message: `Verifikasi lokasi berhasil (${dist}m dari titik pusat sekolah).`,
          });
        } else {
          resolve({
            allowed: false,
            distanceMeters: dist,
            message: `Di luar radius sekolah! Terdeteksi ${dist}m (Maksimal ${config.maxRadiusMeters}m).`,
          });
        }
      },
      (err) => {
        resolve({
          allowed: false,
          distanceMeters: -1,
          message: `Gagal mendapatkan koordinat GPS: ${err.message}. Wajib aktifkan GPS perangkat.`,
        });
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
    );
  });
}

/**
 * 2. Deteksi VPN, Proxy, dan Inkonsistensi Jaringan
 */
export async function detectVpnOrProxyAnomaly(): Promise<{
  isSuspicious: boolean;
  reasons: string[];
  detectedIps: string[];
}> {
  const reasons: string[] = [];
  const detectedIps: string[] = [];

  // A. Pengecekan Zona Waktu (Browser Timezone vs Indonesia)
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const allowedTz = ['Asia/Jakarta', 'Asia/Pontianak', 'Asia/Makassar', 'Asia/Jayapura'];
    if (tz && !allowedTz.includes(tz)) {
      reasons.push(`Zona waktu browser mencurigakan (${tz}), berbeda dari zona waktu Indonesia.`);
    }
  } catch (e) {}

  // B. Pengecekan WebRTC Leak untuk mendeteksi adapter tunneling (tun0, wireguard, vpn subnet)
  try {
    const rtc = new (window.RTCPeerConnection || (window as any).webkitRTCPeerConnection)({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });

    rtc.createDataChannel('');
    const offer = await rtc.createOffer();
    await rtc.setLocalDescription(offer);

    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => {
        rtc.close();
        resolve();
      }, 1500);

      rtc.onicecandidate = (e) => {
        if (!e || !e.candidate) {
          clearTimeout(timeout);
          rtc.close();
          resolve();
          return;
        }

        const cand = e.candidate.candidate;
        const ipMatch = cand.match(/([0-9]{1,3}(\.[0-9]{1,3}){3})/);
        if (ipMatch && ipMatch[1]) {
          const ip = ipMatch[1];
          if (!detectedIps.includes(ip)) {
            detectedIps.push(ip);
          }
          if (ip.startsWith('10.8.') || ip.startsWith('10.0.0.') || ip.startsWith('172.16.')) {
            reasons.push(`Terdeteksi adapter tunneling virtual / VPN subnet (${ip}).`);
          }
        }
      };
    });
  } catch (e) {}

  return {
    isSuspicious: reasons.length > 0,
    reasons,
    detectedIps,
  };
}

/**
 * 3. Pembuatan Device Fingerprint Unik (Canvas + Hardware Specs)
 */
export function generateDeviceFingerprint(): CbtDeviceFingerprint {
  let canvasHash = 'canvas_fallback';
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 40;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.textBaseline = 'top';
      ctx.font = '14px Arial';
      ctx.fillStyle = '#0284c7';
      ctx.fillRect(0, 0, 160, 40);
      ctx.fillStyle = '#f8fafc';
      ctx.fillText('SiMantri-Lock_v4.2', 4, 10);
      canvasHash = canvas.toDataURL().slice(-40);
    }
  } catch (e) {}

  const ua = navigator.userAgent;
  const platform = (navigator as any).userAgentData?.platform || navigator.platform || 'mobile';
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jakarta';
  const res = `${window.screen.width}x${window.screen.height}`;
  const depth = window.screen.colorDepth || 24;
  const cores = navigator.hardwareConcurrency || 4;
  const memory = (navigator as any).deviceMemory || 4;
  const lang = navigator.language || 'id-ID';

  const rawId = `${ua}_${res}_${depth}_${cores}_${memory}_${canvasHash}`;
  let hash = 0;
  for (let i = 0; i < rawId.length; i++) {
    hash = (Math.imul(31, hash) + rawId.charCodeAt(i)) | 0;
  }
  const visitorId = `DEV-${Math.abs(hash).toString(16).toUpperCase()}`;

  return {
    visitorId,
    userAgent: ua,
    screenResolution: res,
    colorDepth: depth,
    hardwareConcurrency: cores,
    deviceMemory: memory,
    platform,
    timezone: tz,
    language: lang,
    canvasHash,
  };
}

/**
 * 4. Single Device Session Lock Validator
 */
export function validateSessionIntegrity(
  currentSessionToken: string,
  serverSessionToken: string,
  localFingerprint: string,
  serverFingerprint: string
): { valid: boolean; reason?: string } {
  if (currentSessionToken !== serverSessionToken) {
    return {
      valid: false,
      reason: 'Sesi akun Anda telah diaktifkan di browser atau perangkat lain. Sesi ini ditutup.',
    };
  }
  if (localFingerprint !== serverFingerprint) {
    return {
      valid: false,
      reason: 'Sidik jari perangkat tidak cocok dengan perangkat saat pertama kali login.',
    };
  }
  return { valid: true };
}

/**
 * 5. Continuous Geofence Monitoring (watchPosition) + Anti-Mock Location selama CBT berlangsung
 */
export function startContinuousGeofenceWatch(
  config: CbtGeofenceConfig,
  onUpdate: (result: { allowed: boolean; distanceMeters: number; message: string; isMockSuspected?: boolean }) => void
): () => void {
  if (!config.enabled) {
    onUpdate({ allowed: true, distanceMeters: 0, message: 'Geofencing dinonaktifkan.' });
    return () => {};
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    onUpdate({
      allowed: false,
      distanceMeters: -1,
      message: 'Browser tidak mendukung Geolocation API atau izin lokasi dimatikan.',
    });
    return () => {};
  }

  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const mockReason = detectMockLocationAnomalies(pos);
      if (mockReason) {
        onUpdate({
          allowed: false,
          distanceMeters: -1,
          isMockSuspected: true,
          message: mockReason,
        });
        return;
      }

      const dist = calculateHaversineDistanceMeters(
        pos.coords.latitude,
        pos.coords.longitude,
        config.schoolLatitude,
        config.schoolLongitude
      );
      if (dist <= config.maxRadiusMeters) {
        onUpdate({
          allowed: true,
          distanceMeters: dist,
          message: `GPS Terkunci di Lokasi Sekolah (${dist}m).`,
        });
      } else {
        onUpdate({
          allowed: false,
          distanceMeters: dist,
          message: `Di luar radius sekolah! Terdeteksi ${dist}m (Maksimal ${config.maxRadiusMeters}m).`,
        });
      }
    },
    (err) => {
      onUpdate({
        allowed: false,
        distanceMeters: -1,
        message: `GPS terputus atau izin ditolak: ${err.message}.`,
      });
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }
  );

  return () => {
    try {
      navigator.geolocation.clearWatch(watchId);
    } catch {}
  };
}

/**
 * Validasi whitelist prefix IP subnet sekolah bila strictIpValidation diaktifkan
 */
export function verifyIpPrefixRestriction(
  ipAddress: string,
  allowedPrefixes: string[]
): { allowed: boolean; reason?: string } {
  if (!allowedPrefixes || allowedPrefixes.length === 0) {
    return { allowed: true };
  }
  const cleanIp = (ipAddress || '').trim();
  const matched = allowedPrefixes.some((prefix) => cleanIp.startsWith(prefix.trim()));
  if (!matched) {
    return {
      allowed: false,
      reason: `IP jaringan Anda (${cleanIp}) berada di luar rentang jaringan Wi-Fi/Lab resmi sekolah.`,
    };
  }
  return { allowed: true };
}

/**
 * 6. Server-side / Cloudflare Edge Network, IP & Server Clock Delta Verification
 */
export async function verifyServerNetworkIntegrity(): Promise<{
  success: boolean;
  ipAddress: string;
  country: string;
  isSuspicious: boolean;
  reasons: string[];
  serverTimestamp: number;
  serverClockOffsetMs: number;
}> {
  const clientStart = Date.now();
  try {
    const res = await fetch(`/api/cbt/network-verify?_t=${clientStart}`, {
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        Pragma: 'no-cache',
        Expires: '0',
      },
    });
    if (res.ok) {
      const parsed = await safeParseJsonResponse(res, 'verifikasi jaringan');
      const json = parsed.data;
      const clientEnd = Date.now();
      if (parsed.ok && json && json.success) {
        const serverTs = Number(json.timestamp) || clientEnd;
        const rttHalf = Math.round((clientEnd - clientStart) / 2);
        const offsetMs = serverTs - (clientEnd - rttHalf);
        return {
          success: true,
          ipAddress: String(json.ipAddress || '0.0.0.0'),
          country: String(json.country || 'ID'),
          isSuspicious: Boolean(json.isSuspicious),
          reasons: Array.isArray(json.reasons) ? json.reasons : [],
          serverTimestamp: serverTs,
          serverClockOffsetMs: offsetMs,
        };
      }
    }
  } catch {}
  return {
    success: false,
    ipAddress: 'Offline/Local',
    country: 'ID',
    isSuspicious: false,
    reasons: [],
    serverTimestamp: Date.now(),
    serverClockOffsetMs: 0,
  };
}


