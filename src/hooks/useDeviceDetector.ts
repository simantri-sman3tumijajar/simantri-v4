import { useEffect, useState } from 'react';

export type DeviceCategory = 'MOBILE' | 'TABLET' | 'DESKTOP';

export interface DeviceCapabilities {
  /** TRUE hanya pada HP Android / iPhone / Tablet agar kamera scan langsung aktif */
  allowDirectCameraScan: boolean;
  /** TRUE hanya pada Laptop / PC agar fitur "Kirim dari HP" (QR/WebRTC) aktif */
  allowSendFromPhone: boolean;
}

export interface DeviceDetectionResult {
  deviceCategory: DeviceCategory;
  isMobileOrTablet: boolean;
  isDesktop: boolean;
  capabilities: DeviceCapabilities;
}

interface NavigatorUAData {
  mobile?: boolean;
  platform?: string;
}

function safeMatchMedia(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia(query).matches;
  } catch {
    return false;
  }
}

/**
 * Evaluasi multi-sinyal sinkron untuk menentukan kategori perangkat fisik secara akurat.
 * Kebal terhadap:
 * - Resize jendela browser laptop/PC menjadi sempit (tetap DESKTOP)
 * - Laptop layar sentuh Windows/Chromebook (tetap DESKTOP)
 * - Mode "Situs Desktop" pada browser Tablet Android / iPadOS (tetap TABLET)
 */
export function detectDeviceSnapshot(): DeviceDetectionResult {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      deviceCategory: 'DESKTOP',
      isMobileOrTablet: false,
      isDesktop: true,
      capabilities: {
        allowDirectCameraScan: false,
        allowSendFromPhone: true,
      },
    };
  }

  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;
  const uaData = (navigator as Navigator & { userAgentData?: NavigatorUAData }).userAgentData;

  // Sinyal 1: Modern User-Agent Client Hints
  const chMobile = uaData?.mobile === true;
  const chPlatform = (uaData?.platform || '').toLowerCase();
  const isChMobilePlatform = chPlatform === 'android' || chPlatform === 'ios';
  const isChDesktopPlatform =
    chPlatform === 'windows' ||
    chPlatform === 'macos' ||
    chPlatform === 'chrome os' ||
    chPlatform === 'chromeos' ||
    chPlatform === 'linux';

  // Sinyal 2: Klasik User-Agent OS Detection
  const isAndroidUA = /android/i.test(ua);
  const isIPhoneOrIPodUA = /iphone|ipod/i.test(ua);
  const isIPadUA = /ipad/i.test(ua);
  const isExplicitTabletUA = /tablet|playbook|silk|kindle/i.test(ua);
  const isOtherMobileUA = /mobile|webos|blackberry|iemobile|opera mini/i.test(ua);
  const isDesktopOSUA = /windows nt|macintosh|mac os x|cros|x11|linux x86_64|linux aarch64/i.test(ua);

  // Sinyal 3: Pointer & Hover Hardware Capabilities
  const isCoarsePrimaryPointer = safeMatchMedia('(pointer: coarse)');
  const hasNoHover = safeMatchMedia('(hover: none)');
  const hasAnyFinePointer = safeMatchMedia('(any-pointer: fine)');
  const hasFinePrimaryPointer = safeMatchMedia('(pointer: fine)');

  // Sinyal 4: Deteksi iPadOS & Tablet Android dalam Mode "Situs Desktop"
  // iPadOS Safari/Chrome sering melaporkan Macintosh + MacIntel + maxTouchPoints > 1
  const isIpadOSDesktopMode =
    (platform === 'MacIntel' || /macintosh/i.test(ua)) &&
    maxTouchPoints > 1 &&
    !isAndroidUA;

  // Tablet Android mode "Situs Desktop" mengirim Linux x86_64/Macintosh UA,
  // namun pointer utamanya coarse, tidak punya hover, multi-touch, dan tidak punya fine pointer
  const isAndroidDesktopSiteTablet =
    maxTouchPoints > 1 &&
    isCoarsePrimaryPointer &&
    hasNoHover &&
    !hasAnyFinePointer &&
    !/windows nt|cros/i.test(ua) &&
    chPlatform !== 'windows' &&
    chPlatform !== 'chrome os' &&
    chPlatform !== 'chromeos';

  // Sinyal 5: Anti-False-Positive Laptop/PC Layar Sentuh (Windows Touch, Chromebook Touch)
  // Perangkat dengan OS Desktop + mouse/trackpad fine pointer wajib tetap DESKTOP
  const isTouchscreenLaptop =
    (isChDesktopPlatform || /windows nt|cros|macintosh|mac os x|linux x86_64/i.test(ua)) &&
    (hasAnyFinePointer || hasFinePrimaryPointer) &&
    !isAndroidUA &&
    !isIPhoneOrIPodUA &&
    !isIPadUA &&
    !isIpadOSDesktopMode &&
    !isChMobilePlatform;

  let deviceCategory: DeviceCategory = 'DESKTOP';

  if (isTouchscreenLaptop) {
    deviceCategory = 'DESKTOP';
  } else if (isIPadUA || isIpadOSDesktopMode || isExplicitTabletUA || isAndroidDesktopSiteTablet) {
    deviceCategory = 'TABLET';
  } else if (isAndroidUA || isIPhoneOrIPodUA || isChMobilePlatform || chMobile || isOtherMobileUA) {
    // Bedakan HP vs Tablet Android berdasarkan string UA dan ukuran layar fisik perangkat mobile
    const shortestPhysicalSide = Math.min(
      window.screen?.width || window.innerWidth,
      window.screen?.height || window.innerHeight
    );
    const looksLikeAndroidTablet =
      isAndroidUA && !/mobile/i.test(ua) && shortestPhysicalSide >= 600;

    deviceCategory = looksLikeAndroidTablet ? 'TABLET' : 'MOBILE';
  } else if (isDesktopOSUA || hasAnyFinePointer || hasFinePrimaryPointer) {
    deviceCategory = 'DESKTOP';
  } else if (maxTouchPoints > 1 && isCoarsePrimaryPointer && hasNoHover) {
    // Fallback perangkat sentuh murni tanpa fine pointer
    const shortestPhysicalSide = Math.min(
      window.screen?.width || window.innerWidth,
      window.screen?.height || window.innerHeight
    );
    deviceCategory = shortestPhysicalSide >= 600 ? 'TABLET' : 'MOBILE';
  }

  const isMobileOrTablet = deviceCategory === 'MOBILE' || deviceCategory === 'TABLET';
  const isDesktop = deviceCategory === 'DESKTOP';

  return {
    deviceCategory,
    isMobileOrTablet,
    isDesktop,
    capabilities: {
      allowDirectCameraScan: isMobileOrTablet,
      allowSendFromPhone: isDesktop,
    },
  };
}

/**
 * Hook terpusat deteksi perangkat fisik (MOBILE | TABLET | DESKTOP) & kemampuan antarmuka.
 * Sinkron sejak render pertama tanpa flicker dan aman terhadap resize browser laptop.
 */
export function useDeviceDetector(): DeviceDetectionResult {
  const [device, setDevice] = useState<DeviceDetectionResult>(() => detectDeviceSnapshot());

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const evaluate = () => {
      const next = detectDeviceSnapshot();
      setDevice((prev) => {
        if (
          prev.deviceCategory === next.deviceCategory &&
          prev.isMobileOrTablet === next.isMobileOrTablet &&
          prev.capabilities.allowDirectCameraScan === next.capabilities.allowDirectCameraScan &&
          prev.capabilities.allowSendFromPhone === next.capabilities.allowSendFromPhone
        ) {
          return prev;
        }
        return next;
      });
    };

    evaluate();

    const queries = [
      '(pointer: coarse)',
      '(any-pointer: fine)',
      '(hover: none)',
    ];
    const mqls: MediaQueryList[] = [];
    if (typeof window.matchMedia === 'function') {
      queries.forEach((q) => {
        try {
          const mql = window.matchMedia(q);
          mqls.push(mql);
          if (typeof mql.addEventListener === 'function') {
            mql.addEventListener('change', evaluate);
          } else if (typeof (mql as MediaQueryList & { addListener?: (cb: () => void) => void }).addListener === 'function') {
            (mql as MediaQueryList & { addListener: (cb: () => void) => void }).addListener(evaluate);
          }
        } catch {
          // Abaikan query yang tidak didukung browser lama
        }
      });
    }

    window.addEventListener('orientationchange', evaluate);
    window.addEventListener('resize', evaluate);

    return () => {
      window.removeEventListener('orientationchange', evaluate);
      window.removeEventListener('resize', evaluate);
      mqls.forEach((mql) => {
        if (typeof mql.removeEventListener === 'function') {
          mql.removeEventListener('change', evaluate);
        } else if (typeof (mql as MediaQueryList & { removeListener?: (cb: () => void) => void }).removeListener === 'function') {
          (mql as MediaQueryList & { removeListener: (cb: () => void) => void }).removeListener(evaluate);
        }
      });
    };
  }, []);

  return device;
}
