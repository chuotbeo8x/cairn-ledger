/**
 * PlatformBridge: Single-codebase hardware & native bridge for Web, PWA, and Capacitor (iOS/Android).
 * Detects Capacitor runtime automatically without breaking Web/PWA builds.
 */

export type RuntimeEnvironment = 'capacitor-ios' | 'capacitor-android' | 'pwa-standalone' | 'web';

interface CapacitorWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: {
      Share?: {
        share: (opts: { title?: string; text?: string; url?: string; dialogTitle?: string }) => Promise<void>;
      };
      Haptics?: {
        impact: (opts: { style?: string }) => Promise<void>;
      };
      BarcodeScanner?: {
        scan: () => Promise<{ barcodes?: Array<{ rawValue?: string }> }>;
      };
    };
  };
}

export interface PlatformInfo {
  env: RuntimeEnvironment;
  isNativeCapacitor: boolean;
  isStandalonePwa: boolean;
  supportsWebShare: boolean;
  supportsBarcodeDetector: boolean;
  labelVi: string;
  labelEn: string;
}

export function getPlatformInfo(): PlatformInfo {
  const win = window as CapacitorWindow;
  const cap = win.Capacitor;
  const isNative = Boolean(cap?.isNativePlatform?.());
  const capPlatform = cap?.getPlatform?.() ?? '';
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;

  let env: RuntimeEnvironment = 'web';
  let labelVi = 'Trình duyệt Web';
  let labelEn = 'Web Browser';

  if (isNative && capPlatform === 'ios') {
    env = 'capacitor-ios';
    labelVi = 'Capacitor iOS App';
    labelEn = 'Capacitor iOS App';
  } else if (isNative && capPlatform === 'android') {
    env = 'capacitor-android';
    labelVi = 'Capacitor Android App';
    labelEn = 'Capacitor Android App';
  } else if (isStandalone) {
    env = 'pwa-standalone';
    labelVi = 'Ứng dụng PWA (Độc lập)';
    labelEn = 'Standalone PWA';
  }

  return {
    env,
    isNativeCapacitor: isNative,
    isStandalonePwa: isStandalone,
    supportsWebShare: typeof navigator !== 'undefined' && typeof navigator.share === 'function',
    supportsBarcodeDetector: typeof window !== 'undefined' && 'BarcodeDetector' in window,
    labelVi,
    labelEn,
  };
}

export async function triggerHaptic(): Promise<void> {
  const win = window as CapacitorWindow;
  try {
    if (win.Capacitor?.Plugins?.Haptics) {
      await win.Capacitor.Plugins.Haptics.impact({ style: 'LIGHT' });
      return;
    }
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(12);
    }
  } catch {
    // Ignore haptic errors on unsupported browsers
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      await triggerHaptic();
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface SharePayload {
  title: string;
  text: string;
  url?: string;
  fileBlob?: Blob;
  filename?: string;
}

/**
 * Unified Share Bridge:
 * 1. Capacitor Share Plugin (iOS / Android Native)
 * 2. Web Share API Level 2 (including PNG file attachment if supported)
 * 3. Graceful Desktop/Zalo Fallback (auto-download PNG + copy text/link to clipboard)
 */
export async function shareContent(payload: SharePayload): Promise<{ method: 'capacitor' | 'web-share' | 'fallback'; ok: boolean }> {
  const win = window as CapacitorWindow;
  await triggerHaptic();

  // 1. Capacitor Native Share
  if (win.Capacitor?.isNativePlatform?.() && win.Capacitor?.Plugins?.Share) {
    try {
      await win.Capacitor.Plugins.Share.share({
        title: payload.title,
        text: payload.text,
        url: payload.url,
        dialogTitle: payload.title,
      });
      return { method: 'capacitor', ok: true };
    } catch {
      // Fall through
    }
  }

  // 2. Web Share API (Mobile Safari / Chrome / PWA)
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      if (payload.fileBlob && payload.filename) {
        const file = new File([payload.fileBlob], payload.filename, { type: payload.fileBlob.type || 'image/png' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: payload.title,
            text: payload.text,
            url: payload.url,
            files: [file],
          });
          return { method: 'web-share', ok: true };
        }
      }
      await navigator.share({
        title: payload.title,
        text: payload.text,
        url: payload.url,
      });
      return { method: 'web-share', ok: true };
    } catch {
      // User dismissed or browser blocked inside iframe; use reliable fallback
    }
  }

  // 3. Fallback: Download PNG if present + Copy summary text & link
  if (payload.fileBlob && payload.filename) {
    triggerBlobDownload(payload.fileBlob, payload.filename);
  }
  const combined = payload.url ? `${payload.text}\n${payload.url}` : payload.text;
  await copyText(combined);
  return { method: 'fallback', ok: true };
}

/**
 * Native Capacitor Barcode Scanner entry point (if wrapped natively).
 * Returns scanned string or null to let Web QR Scanner modal handle camera/input.
 */
export async function tryNativeQrScan(): Promise<string | null> {
  const win = window as CapacitorWindow;
  if (win.Capacitor?.isNativePlatform?.() && win.Capacitor?.Plugins?.BarcodeScanner) {
    try {
      const result = await win.Capacitor.Plugins.BarcodeScanner.scan();
      return result.barcodes?.[0]?.rawValue ?? null;
    } catch {
      return null;
    }
  }
  return null;
}

export const PlatformBridge = {
  getPlatformInfo,
  triggerHaptic,
  copyText,
  triggerBlobDownload,
  shareContent,
  tryNativeQrScan,
};
