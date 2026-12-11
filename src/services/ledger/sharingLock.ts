import { doc, getDoc } from 'firebase/firestore';
import { db } from '../../lib/firebase.ts';
import { SHARE_LOCKS_COLLECTION } from '../../core/moderation.ts';
import { isFirestorePermissionDenied } from './shared.ts';
import { WorkspaceSharingLockedError } from './sharingLockError.ts';

export { WorkspaceSharingLockedError, sharingErrorText } from './sharingLockError.ts';

async function isWorkspaceSharingLocked(workspaceId: string): Promise<boolean> {
  try {
    return (await getDoc(doc(db, SHARE_LOCKS_COLLECTION, workspaceId))).exists();
  } catch {
    // Không đọc được dấu khóa thì giữ nguyên lỗi gốc cho người dùng.
    return false;
  }
}

/**
 * Gọi khi ghi link công khai hoặc lời mời bị Firestore từ chối: nếu quỹ đang bị khóa chia sẻ
 * thì đổi lỗi thành câu báo dễ hiểu. Chỉ đọc dấu khóa khi đã bị từ chối, để không tốn thêm lượt đọc.
 */
export async function throwIfSharingLocked(error: unknown, workspaceId: string | undefined): Promise<void> {
  if (!workspaceId || !isFirestorePermissionDenied(error)) return;
  if (await isWorkspaceSharingLocked(workspaceId)) throw new WorkspaceSharingLockedError();
}
