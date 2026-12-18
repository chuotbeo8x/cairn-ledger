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

    // 5-7. On mobile (<lg), exercise QuickTransactionSheet & bottom Menu; on desktop, exercise sidebar navigation
    await page.getByRole('button', { name: 'Quay lại danh sách thành viên' }).click();
    await page.getByRole('button', { name: 'Tổng quan' }).first().click();
    await assertNoHorizontalOverflow(page);

    if (testInfo.project.name === 'mobile') {
      // Open QuickTransactionSheet options, switch to Thu quỹ, record 1tr contribution
      await page.getByRole('button', { name: 'Tùy chọn' }).click();
      await page.getByRole('button', { name: 'Thu quỹ', exact: true }).click();
      const contribInput = page.getByPlaceholder(/500k đóng quỹ/i);
      await contribInput.fill('1tr Đóng quỹ đầu kỳ');
      await page.getByRole('button', { name: 'Lưu', exact: true }).click();
      await expect(page.getByText('1.000.000 ₫').first()).toBeVisible();

      // Open options again if collapsed, switch to Chi tiêu, record 200k expense
      const optionsBtn = page.getByRole('button', { name: 'Tùy chọn' });
      if (await optionsBtn.isVisible().catch(() => false)) {
        await optionsBtn.click();
      }
      await page.getByRole('button', { name: 'Chi tiêu', exact: true }).click();
      const expenseInput = page.getByPlaceholder(/Gõ nhanh:/i);
      await expenseInput.fill('200k Ăn trưa nhóm');
      await page.getByRole('button', { name: 'Lưu', exact: true }).click();

      // Navigate to Ledger (Thu chi) & confirm both transactions are visible without horizontal overflow
      await page.getByRole('button', { name: 'Thu chi' }).first().click();
      await expect(page.getByText('Đóng quỹ đầu kỳ').first()).toBeVisible();
      await expect(page.getByText('Ăn trưa nhóm').first()).toBeVisible();
      await assertNoHorizontalOverflow(page);

      // Open Menu -> Quyết toán kỳ & confirm settlement preview renders cleanly without horizontal overflow
      await page.getByRole('button', { name: 'Menu' }).first().click();
      await page.getByRole('button', { name: /Quyết toán kỳ/i }).first().click();
      await expect(page.getByText(/Bước 1|Step 1/).first()).toBeVisible();
      await assertNoHorizontalOverflow(page);
    } else {
      await page.getByRole('button', { name: 'Sổ thu chi' }).first().click();
      await assertNoHorizontalOverflow(page);

      await page.getByRole('button', { name: /Quyết toán kỳ/i }).first().click();
      await expect(page.getByText(/Bước 1|Step 1/).first()).toBeVisible();
      await assertNoHorizontalOverflow(page);
    }

    expect(pageErrors).toEqual([]);
  });
});
