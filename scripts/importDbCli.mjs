import fs from 'fs';
import path from 'path';

const inputArg = process.argv[2];

console.log('====================================================');
console.log('   FUNDHUB / CAIRN LEDGER — LEGACY DB IMPORT TOOL   ');
console.log('====================================================\n');

if (!inputArg) {
  console.error('Usage: npm run import:inspect -- /path/to/backup.json');
  console.error('Note: Do NOT place production database backups inside public/ or commit them to Git.');
  process.exit(1);
}

const defaultFile = path.resolve(inputArg);
if (!fs.existsSync(defaultFile)) {
  console.error('File not found:', defaultFile);
  process.exit(1);
}

const rawText = fs.readFileSync(defaultFile, 'utf8');
const data = JSON.parse(rawText);

const funds = data.funds || {};
console.log(`Phat hien ${Object.keys(funds).length} Quy trong tap tin:\n`);

for (const [id, f] of Object.entries(funds)) {
  const subs = f._subcollections || {};
  const members = subs.members || {};
  const expenses = subs.expenses || {};
  const txs = subs.transactions || {};
  const cbrs = subs.contributions || {};
  const settlements = subs.settlements || {};

  let totalExpenseAmount = 0;
  for (const exp of Object.values(expenses)) {
    totalExpenseAmount += Math.abs(Number(exp.amount) || 0);
  }

  console.log(`- [${id}] "${f.name}"`);
  console.log(`  + The loai: ${f.category || 'N/A'} | Don vi tien te: ${f.currency || 'VND'}`);
  console.log(`  + Thanh vien: ${Object.keys(members).length} nguoi`);
  console.log(`  + Khoan chi tieu: ${Object.keys(expenses).length} khoan (Tong: ${new Intl.NumberFormat('vi-VN').format(totalExpenseAmount)} VND)`);
  console.log(`  + Giao dich tong hop: ${Object.keys(txs).length} giao dich`);
  console.log(`  + Luot dong quy: ${Object.keys(cbrs).length} luot`);
  console.log(`  + Dot quyet toan: ${Object.keys(settlements).length} dot`);
  console.log(`  + So du hien tai: ${new Intl.NumberFormat('vi-VN').format(Number(f.currentBalance) || 0)} VND\n`);
}

console.log('-> Ban co the thuc hien import truc tiep qua giao dien Web tai http://localhost:3000/');
console.log('-> Nhan vao bieu tuong "Import co so du lieu cu" (icon Database) tren thanh dieu huong hoac trong phan Cai dat.\n');
