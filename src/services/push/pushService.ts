import { collection, deleteDoc, doc, getDocs, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { db } from '../../lib/firebase.ts';
import { firebaseApp } from '../../lib/firebaseAuth.ts';
import { getPlatformInfo } from '../../core/platformBridge.ts';
import { PUSH_DEVICES_COLLECTION, pushDeviceId, type PushPlatform } from '../../core/pushMessages.ts';
import type { Lang } from '../../types/ledger.ts';

// Nhận thông báo chung trên Android (Capacitor) và trình duyệt (Firebase Cloud Messaging) (tính năng F).

export type PushPermission = 'granted' | 'denied' | 'prompt' | 'unsupported';

const DEVICE_KEY = 'fundhub_push_device_v1';
const SNOOZE_KEY = 'fundhub_push_prompt_snooze_v1';
const SNOOZE_MS = 14 * 24 * 3_600_000;
const SW_READY_TIMEOUT_MS = 10_000;
const FORGET_TIMEOUT_MS = 3_000;

function vapidKey(): string {
  return (import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim();
}

/** Thiết bị này nhận thông báo bằng cách nào; null nếu không nhận được (iPhone app, trình duyệt cũ, chưa cấu hình). */
export function pushPlatform(): PushPlatform | null {
  if (typeof window === 'undefined') return null;
  const env = getPlatformInfo().env;
  if (env === 'capacitor-android') return 'android';
  if (env === 'capacitor-ios') return null;
  const hasWebPush = 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
  return hasWebPush && vapidKey() ? 'web' : null;
}

export async function getPushPermission(): Promise<PushPermission> {
  const platform = pushPlatform();
  if (!platform) return 'unsupported';
  if (platform === 'android') {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    const { receive } = await PushNotifications.checkPermissions();
    if (receive === 'granted') return 'granted';
    return receive === 'denied' ? 'denied' : 'prompt';
  }
  const state = Notification.permission;
  return state === 'default' ? 'prompt' : state;
}

async function requestPermission(platform: PushPlatform): Promise<boolean> {
  if (platform === 'android') {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    return (await PushNotifications.requestPermissions()).receive === 'granted';
  }
  return (await Notification.requestPermission()) === 'granted';
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('push-timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function androidToken(): Promise<string> {
  const { PushNotifications } = await import('@capacitor/push-notifications');
  const token = new Promise<string>((resolve, reject) => {
    void PushNotifications.addListener('registration', (t) => resolve(t.value));
    void PushNotifications.addListener('registrationError', (e) => reject(new Error(e.error)));
  });
  await PushNotifications.register();
  try {
    return await withTimeout(token, SW_READY_TIMEOUT_MS);
  } finally {
    await PushNotifications.removeAllListeners();
  }
}

async function webToken(): Promise<string> {
  const { getMessaging, getToken, isSupported } = await import('firebase/messaging');
  if (!(await isSupported())) throw new Error('push-unsupported');
  // Dùng service worker sẵn có của app (đã nạp public/push-sw.js để hiện thông báo).
  const registration = await withTimeout(navigator.serviceWorker.ready, SW_READY_TIMEOUT_MS);
  return getToken(getMessaging(firebaseApp), { vapidKey: vapidKey(), serviceWorkerRegistration: registration });
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

interface SavedDevice {
  uid: string;
  id: string;
}

function readSavedDevice(): SavedDevice | null {
  try {
    const raw = JSON.parse(localStorage.getItem(DEVICE_KEY) || 'null') as SavedDevice | null;
    return raw && typeof raw.uid === 'string' && typeof raw.id === 'string' ? raw : null;
  } catch {
    return null;
  }
}

async function myDevices(uid: string) {
  return (await getDocs(query(collection(db, PUSH_DEVICES_COLLECTION), where('uid', '==', uid)))).docs;
}

/** Người đã tắt "Nhận tin chung" ở một máy thì máy mới cũng tắt theo. */
async function currentOptIn(uid: string, deviceId: string): Promise<boolean> {
  const devices = await myDevices(uid);
  const same = devices.find((d) => d.id === deviceId);
  if (same) return same.data().general_opt_in !== false;
  return devices.every((d) => d.data().general_opt_in !== false);
}

async function saveDevice(uid: string, lang: Lang, platform: PushPlatform, token: string): Promise<void> {
  const id = pushDeviceId(uid, await sha256Hex(token));
  const optIn = await currentOptIn(uid, id);
  await setDoc(doc(db, PUSH_DEVICES_COLLECTION, id), {
    uid,
    token,
    platform,
    lang,
    general_opt_in: optIn,
    updated_at: serverTimestamp(),
  });
  localStorage.setItem(DEVICE_KEY, JSON.stringify({ uid, id }));
}

/**
 * Xin quyền (nếu `ask`) rồi ghi nhớ thiết bị. Gọi mỗi lần mở app với `ask: false` để cập nhật mã thiết bị
 * và ngôn ngữ. Trả về quyền sau cùng.
 */
export async function registerPushDevice(params: { uid: string; lang: Lang; ask: boolean }): Promise<PushPermission> {
  const platform = pushPlatform();
  if (!platform || !params.uid) return 'unsupported';
  let permission = await getPushPermission();
  if (permission === 'prompt' && params.ask) {
    permission = (await requestPermission(platform)) ? 'granted' : await getPushPermission();
  }
  if (permission !== 'granted') return permission;
  const token = platform === 'android' ? await androidToken() : await webToken();
  await saveDevice(params.uid, params.lang, platform, token);
  return 'granted';
}

/** Khi đăng xuất: máy này thôi nhận thông báo của tài khoản đó. */
export async function forgetPushDevice(uid: string): Promise<void> {
  const saved = readSavedDevice();
  if (!saved || saved.uid !== uid) return;
  localStorage.removeItem(DEVICE_KEY);
  // Khi mất mạng lệnh xoá chờ mãi; không để việc đăng xuất bị treo vì nó.
  await withTimeout(deleteDoc(doc(db, PUSH_DEVICES_COLLECTION, saved.id)), FORGET_TIMEOUT_MS);
}

export async function readGeneralOptIn(uid: string): Promise<boolean> {
  const devices = await myDevices(uid);
  return devices.every((d) => d.data().general_opt_in !== false);
}

/** Bật/tắt "Nhận tin chung từ fundhub" trên mọi thiết bị của người này. */
export async function setGeneralOptIn(uid: string, enabled: boolean): Promise<void> {
  const devices = await myDevices(uid);
  await Promise.all(
    devices.map((d) => updateDoc(d.ref, { general_opt_in: enabled, updated_at: serverTimestamp() })),
  );
}

export function isPushPromptSnoozed(nowMs = Date.now()): boolean {
  const until = Number(localStorage.getItem(SNOOZE_KEY) || 0);
  return Number.isFinite(until) && until > nowMs;
}

export function snoozePushPrompt(nowMs = Date.now()): void {
  localStorage.setItem(SNOOZE_KEY, String(nowMs + SNOOZE_MS));
}
