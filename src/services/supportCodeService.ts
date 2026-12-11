import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';
import { db } from '../lib/firebase.ts';
import { generateSupportCode, SUPPORT_CODE_TTL_MS, SUPPORT_CODES_COLLECTION } from '../core/supportCode.ts';

export interface ActiveSupportCode {
  code: string;
  expiresAtMs: number;
}

/** Mã hỗ trợ còn hạn của chính người đang đăng nhập, hoặc null. */
export async function fetchMySupportCode(uid: string, nowMs = Date.now()): Promise<ActiveSupportCode | null> {
  const snap = await getDoc(doc(db, SUPPORT_CODES_COLLECTION, uid));
  if (!snap.exists()) return null;
  const data = snap.data() as { code?: unknown; expires_at?: unknown };
  const expiresAtMs = data.expires_at instanceof Timestamp ? data.expires_at.toMillis() : 0;
  if (typeof data.code !== 'string' || expiresAtMs <= nowMs) return null;
  return { code: data.code, expiresAtMs };
}

/** Tạo mã mới. Mã cũ (nếu có) bị ghi đè nên hết hiệu lực ngay. */
export async function createMySupportCode(uid: string, nowMs = Date.now()): Promise<ActiveSupportCode> {
  const code = generateSupportCode();
  const expiresAtMs = nowMs + SUPPORT_CODE_TTL_MS;
  await setDoc(doc(db, SUPPORT_CODES_COLLECTION, uid), {
    code,
    uid,
    created_at: serverTimestamp(),
    expires_at: Timestamp.fromMillis(expiresAtMs),
  });
  return { code, expiresAtMs };
}

export async function cancelMySupportCode(uid: string): Promise<void> {
  await deleteDoc(doc(db, SUPPORT_CODES_COLLECTION, uid));
}
