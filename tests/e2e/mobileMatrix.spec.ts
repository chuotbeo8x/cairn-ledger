import { expect, Page, test } from '@playwright/test';

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe('Mobile & Cross-Flow UI Matrix E2E (Local Mode)', () => {
  test('creates a group fund, adds single & bulk members via AddMemberSheet, and navigates core screens without horizontal overflow', async ({
    page,
  }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/*googleapis.com/**', (route) => route.abort());
    await page.route('**/*firebaseio.com/**', (route) => route.abort());

    if (testInfo.project.name === 'mobile') {
      await page.setViewportSize({ width: 375, height: 812 });
    }

    // 1. Enter Local Mode from Landing Page
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /Dùng ngay trên máy/i }).first().click();
    await expect(page.getByRole('heading', { level: 2, name: 'Chưa có quỹ nào' })).toBeVisible();
    await assertNoHorizontalOverflow(page);

    // 2. Create Group Fund ("Quỹ Du Lịch Matrix")
    await page.locator('main').getByRole('button', { name: 'Tạo quỹ mới', exact: true }).click();
    await page.locator('#create-fund-name').fill('Quỹ Du Lịch Matrix');
    await page.getByRole('button', { name: 'Tạo quỹ ngay' }).click();

    await expect(page.locator('main').getByRole('heading', { level: 2, name: 'Quỹ Du Lịch Matrix' })).toBeVisible();
    await assertNoHorizontalOverflow(page);

    // 3. Navigate to Members tab & verify AddMemberSheet (Single + Save & Add Another + Bulk)
    await page.getByRole('button', { name: 'Thành viên' }).first().click();
    await expect(page.getByRole('heading', { level: 3, name: /Thành viên/ })).toBeVisible();
    await assertNoHorizontalOverflow(page);

    await page.getByRole('button', { name: 'Thêm', exact: true }).first().click();
    const sheet = page.getByRole('dialog', { name: 'Thêm thành viên' });
    await expect(sheet).toBeVisible();
    await assertNoHorizontalOverflow(page);

    await sheet.getByLabel('Tên hiển thị').fill('Dũng');
    await sheet.getByRole('button', { name: 'Lưu & thêm tiếp' }).click();
    await expect(sheet.getByText('Đã thêm (1)')).toBeVisible();

    await sheet.getByRole('tab', { name: 'Thêm nhiều người' }).click();
    const countBadge = sheet.getByText('0 tên hợp lệ');
    await expect(countBadge).toBeVisible();
    if (testInfo.project.name === 'mobile') {
      // Ensure count badge never wraps to 2 lines
      const badgeBox = await countBadge.boundingBox();
      expect(badgeBox).not.toBeNull();
      expect(badgeBox?.height ?? 99).toBeLessThan(28);
    }

    await sheet.getByLabel(/Danh sách tên/).fill('Lan, Minh\nHà');
    await sheet.getByRole('button', { name: 'Thêm 3 thành viên' }).click();
    await expect(sheet).toBeHidden();

    // 4. Open Member Profile Panel for Dũng & check mobile transaction history layout
    await page.getByText('Dũng', { exact: true }).first().click();
    await expect(page.getByText('Lịch sử giao dịch liên quan')).toBeVisible();
    await assertNoHorizontalOverflow(page);

    expect(pageErrors).toEqual([]);
  });
});
