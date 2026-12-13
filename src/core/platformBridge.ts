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
        share: (opts: {
          title?: string;
          text?: string;
          url?: string;
          files?: string[];
          dialogTitle?: string;
        }) => Promise<void>;
      };
      Filesystem?: {
        writeFile: (opts: {
          path: string;
          data: string;
          directory?: string;
          recursive?: boolean;
        }) => Promise<{ uri: string }>;
        getUri: (opts: { path: string; directory?: string }) => Promise<{ uri: string }>;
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

export type InAppBrowserKind = 'zalo' | 'messenger' | 'facebook';

/**
 * Detects restricted social/chat in-app WebViews (Zalo, Messenger, Facebook)
 * where Google OAuth sign-in is commonly blocked or fails.
 */
export function detectInAppBrowser(userAgent?: string): InAppBrowserKind | null {
  const ua =
    userAgent ??
    (typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
      ? navigator.userAgent
      : '');
  if (!ua) return null;
  if (/Zalo/i.test(ua)) return 'zalo';
  if (/Messenger|FBAN\/Messenger|Orca-Android/i.test(ua)) return 'messenger';
  if (/FBAN|FBAV|FB_IAB|FBIOS|FB4A/i.test(ua)) return 'facebook';
  return null;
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

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to encode file for sharing'));
    reader.readAsDataURL(blob);
  });
}

async function writeCacheBlobForNativeShare(blob: Blob, filename: string): Promise<string | null> {
  const win = window as CapacitorWindow;
  const fsPlugin = win.Capacitor?.Plugins?.Filesystem;
  if (!win.Capacitor?.isNativePlatform?.() || !fsPlugin) return null;
  const safeName = `${Date.now()}_${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  try {
    const base64 = await blobToBase64(blob);
    const res = await fsPlugin.writeFile({
      path: safeName,
      data: base64,
      directory: 'CACHE',
      recursive: true,
    });
    if (res?.uri) return res.uri;
    const uriRes = await fsPlugin.getUri({ path: safeName, directory: 'CACHE' });
    return uriRes?.uri || null;
  } catch {
    return null;
  }
}

function downloadBlobViaAnchor(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const win = window as CapacitorWindow;
  if (
    win.Capacitor?.isNativePlatform?.() &&
    win.Capacitor?.Plugins?.Filesystem &&
    win.Capacitor?.Plugins?.Share
  ) {
    void (async () => {
      const uri = await writeCacheBlobForNativeShare(blob, filename);
      if (uri && win.Capacitor?.Plugins?.Share) {
        try {
          await win.Capacitor.Plugins.Share.share({
            title: filename,
            files: [uri],
            dialogTitle: filename,
          });
          return;
        } catch {
          // Fall through to anchor download
        }
      }
      downloadBlobViaAnchor(blob, filename);
    })();
    return;
  }
  downloadBlobViaAnchor(blob, filename);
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
      let fileUris: string[] | undefined;
      if (payload.fileBlob && payload.filename) {
        const uri = await writeCacheBlobForNativeShare(payload.fileBlob, payload.filename);
        if (uri) fileUris = [uri];
      }
      await win.Capacitor.Plugins.Share.share({
        title: payload.title,
        text: payload.text,
        url: payload.url,
        ...(fileUris ? { files: fileUris } : {}),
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
  detectInAppBrowser,
  triggerHaptic,
  copyText,
  triggerBlobDownload,
  shareContent,
  tryNativeQrScan,
};
