/**
 * Bổ sung hai trường `system_kind` và `parent_tx_type` cho giao dịch cũ (ghi trước bản sửa 12/2026).
 *
 * Mặc định chỉ CHẠY THỬ: đọc dữ liệu, in ra sẽ đổi gì, không ghi gì cả.
 * Thêm --apply để ghi thật. Nên sao lưu Firestore trước khi ghi thật.
 *
 * Cách chạy (cần quyền quản trị dự án Firebase qua Application Default Credentials):
 *   npm i --no-save firebase-admin
 *   GOOGLE_APPLICATION_CREDENTIALS=/duong/dan/service-account.json \
 *     npx tsx scripts/backfillSystemKind.mjs --project <firebase-project-id> [--database <db_id>] [--workspace <ws_id>] [--apply]
 *
 * --database: mặc định lấy từ firebase.json (cùng cơ sở dữ liệu mà lệnh triển khai luật dùng).
 *
 * Cách đoán loại bút toán dùng đúng hàm `inferLegacySystemKind` của app, nên kết quả khớp với
 * cách app đang hiển thị dữ liệu cũ. Script chạy lại nhiều lần cũng an toàn: chỉ bổ sung trường còn thiếu.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inferLegacySystemKind } from '../src/core/ledgerMath.ts';
import { SYSTEM_KINDS } from '../src/types/ledger.ts';

const BATCH_SIZE = 400;
const PARENT_TYPE_MARKER = /\[PARENT_TYPE:([A-Z_]+)\]/;

function readArg(name) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 ? process.argv[idx + 1] : '';
}

/** Cơ sở dữ liệu Firestore mặc định của dự án, đọc từ firebase.json (khớp với nơi triển khai luật). */
function defaultDatabaseId() {
  try {
    const config = JSON.parse(fs.readFileSync(new URL('../firebase.json', import.meta.url), 'utf8'));
    return config?.firestore?.database || '(default)';
  } catch {
    return '(default)';
  }
}

async function loadAdmin() {
  try {
    const app = await import('firebase-admin/app');
    const firestore = await import('firebase-admin/firestore');
    return { app, firestore };
  } catch {
    console.error('Chưa có firebase-admin. Cài tạm bằng: npm i --no-save firebase-admin');
    process.exit(1);
  }
}

/**
 * Trả về các trường cần bổ sung cho một giao dịch, hoặc null nếu không cần đổi.
 * parent_tx_type chỉ được điền khi tìm thấy giao dịch gốc; nếu không thấy gốc mà ghi chú cũ có
 * [PARENT_TYPE:...] thì để trống trường, app sẽ tiếp tục đọc theo ghi chú cũ như trước.
 */
export function planBackfill(tx, txById) {
  const patch = {};
  if (typeof tx.system_kind !== 'string' || !SYSTEM_KINDS.includes(tx.system_kind)) {
    patch.system_kind = inferLegacySystemKind({
      tx_type: tx.tx_type,
      transfer_tag: tx.transfer_tag || '',
      title: tx.title || '',
      notes: tx.notes || '',
      parent_transaction_id: tx.parent_transaction_id || '',
      payer_member_id: tx.payer_member_id || '',
    });
  }
  if (typeof tx.parent_tx_type !== 'string') {
    const parent = tx.parent_transaction_id ? txById.get(tx.parent_transaction_id) : undefined;
    if (parent) {
      patch.parent_tx_type = parent.tx_type;
    } else if (!(tx.tx_type === 'REFUND' && PARENT_TYPE_MARKER.test(tx.notes || ''))) {
      patch.parent_tx_type = '';
    }
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

async function main() {
  const projectId = readArg('--project');
  const onlyWorkspaceId = readArg('--workspace');
  const apply = process.argv.includes('--apply');
  const databaseId = readArg('--database') || defaultDatabaseId();
  if (!projectId) {
    console.error('Thiếu --project <firebase-project-id>.');
    process.exit(1);
  }

  const { app, firestore } = await loadAdmin();
  app.initializeApp({ projectId });
  const db = firestore.getFirestore(databaseId);

  console.log(`Dự án: ${projectId} | Cơ sở dữ liệu: ${databaseId} | Chế độ: ${apply ? 'GHI THẬT' : 'chạy thử (không ghi)'}`);

  const workspaceIds = onlyWorkspaceId
    ? [onlyWorkspaceId]
    : (await db.collection('workspaces').select().get()).docs.map((d) => d.id);

  let totalPlanned = 0;
  const kindCounts = new Map();
  const keptLegacyParent = [];

  for (const wsId of workspaceIds) {
    const snap = await db.collection('workspaces').doc(wsId).collection('transactions').get();
    const txById = new Map(snap.docs.map((d) => [d.id, d.data()]));
    const updates = [];
    for (const d of snap.docs) {
      const tx = d.data();
      const patch = planBackfill(tx, txById);
      if (!patch) continue;
      updates.push({ ref: d.ref, patch });
      if (patch.system_kind !== undefined) {
        kindCounts.set(patch.system_kind || '(thường)', (kindCounts.get(patch.system_kind || '(thường)') || 0) + 1);
      }
      if (patch.parent_tx_type === undefined && typeof tx.parent_tx_type !== 'string') {
        keptLegacyParent.push(`${wsId}/${d.id}`);
      }
    }
    totalPlanned += updates.length;
    console.log(`- ${wsId}: ${snap.size} giao dịch, cần bổ sung ${updates.length}`);

    if (!apply) continue;
    for (let i = 0; i < updates.length; i += BATCH_SIZE) {
      const batch = db.batch();
      updates.slice(i, i + BATCH_SIZE).forEach((u) => batch.update(u.ref, u.patch));
      await batch.commit();
    }
  }

  console.log(`\nTổng cộng ${totalPlanned} giao dịch ${apply ? 'đã được bổ sung' : 'sẽ được bổ sung'}.`);
  console.log('Phân loại system_kind:');
  for (const [kind, count] of kindCounts) console.log(`  ${kind}: ${count}`);
  if (keptLegacyParent.length > 0) {
    console.log(`\n${keptLegacyParent.length} khoản hoàn tiền không còn giao dịch gốc, giữ cách đọc theo ghi chú cũ:`);
    keptLegacyParent.slice(0, 20).forEach((p) => console.log(`  ${p}`));
  }
  if (!apply) console.log('\nChưa ghi gì. Thêm --apply để ghi thật (nên sao lưu trước).');
}

// path.basename hiểu cả dấu \ của Windows lẫn dấu / của macOS / Linux.
const isDirectRun =
  Boolean(process.argv[1]) && path.basename(fileURLToPath(import.meta.url)) === path.basename(process.argv[1]);
if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
