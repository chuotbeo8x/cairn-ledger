import { expect, test } from '@playwright/test';

test.describe('Cairn Ledger public routes & PWA E2E smoke tests', () => {
  test('Landing page renders, toggles vi/en, has zero horizontal overflow, and defers Firestore bundle before sign-in', async ({
    page,
  }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const scriptUrls: string[] = [];
    page.on('request', (req) => {
      if (req.resourceType() === 'script') {
        scriptUrls.push(req.url());
      }
    });

    await page.route('**/*googleapis.com/**', (route) => route.abort());
    await page.route('**/*firebaseio.com/**', (route) => route.abort());

    await page.goto('/', { waitUntil: 'domcontentloaded' });

    await expect(
      page.getByRole('heading', {
        level: 1,
        name: 'Một nơi duy nhất cho mọi quỹ chung, quỹ nhóm và chi tiêu.',
      }),
    ).toBeVisible();

    const overflowInitial = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflowInitial).toBeLessThanOrEqual(1);

    if (testInfo.project.name === 'mobile') {
      await page.setViewportSize({ width: 360, height: 800 });
      const overflowSmallMobile = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflowSmallMobile).toBeLessThanOrEqual(1);
    }

    await page.locator('button[aria-label="Switch to English"]').first().click();
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: 'One clear ledger for every personal, group, and team fund.',
      }),
    ).toBeVisible();

    await page.locator('button[aria-label="Chuyển sang Tiếng Việt"]').first().click();
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: 'Một nơi duy nhất cho mọi quỹ chung, quỹ nhóm và chi tiêu.',
      }),
    ).toBeVisible();

    const loadedResources = await page.evaluate(() =>
      performance.getEntriesByType('resource').map((entry) => entry.name),
    );
    expect(
      [...scriptUrls, ...loadedResources].some((url) =>
        url.includes('vendor-firebase-firestore'),
      ),
    ).toBe(false);

    expect(pageErrors).toEqual([]);
  });

  test('Legal pages (/privacy and /terms) render and support language toggle cleanly', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/*googleapis.com/**', (route) => route.abort());
    await page.route('**/*firebaseio.com/**', (route) => route.abort());

    await page.goto('/privacy', { waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Chính sách bảo mật FundHub' }),
    ).toBeVisible();

    await page.locator('button[aria-label="Switch to English"]').first().click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'FundHub Privacy Policy' }),
    ).toBeVisible();

    await page.locator('button[aria-label="Chuyển sang Tiếng Việt"]').first().click();
    await page.goto('/terms', { waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Điều khoản dịch vụ FundHub' }),
    ).toBeVisible();

    await page.locator('button[aria-label="Switch to English"]').first().click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'FundHub Terms of Service' }),
    ).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('Unauthenticated /import route renders restore prompt and allows returning home', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/*googleapis.com/**', (route) => route.abort());
    await page.route('**/*firebaseio.com/**', (route) => route.abort());

    await page.goto('/import', { waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('heading', { name: 'Khôi phục Quỹ Cũ' }),
    ).toBeVisible();

    await expect(page.getByRole('button', { name: /Google/i })).toBeVisible();
    await page.getByRole('button', { name: /Về trang chủ/i }).click();

    await expect(
      page.getByRole('heading', {
        level: 1,
        name: 'Một nơi duy nhất cho mọi quỹ chung, quỹ nhóm và chi tiêu.',
      }),
    ).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('Public cycle (/p/:token#m=...) and Quick Join (/join/:token) enforce noindex, scrub secrets, and degrade safely', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/*googleapis.com/**', (route) => route.abort());
    await page.route('**/*firebaseio.com/**', (route) => route.abort());

    await page.goto('/p/test_nonexistent_token_123456#m=secret_claim_token_999', {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      page.locator('meta[name="robots"][content="noindex, nofollow"]'),
    ).toHaveCount(1);
    await expect(page).toHaveURL(/\/p\/test_nonexistent_token_123456$/);
    await expect(page.locator('#root')).toBeVisible();

    await page.goto('/join/test_nonexistent_join_123456', {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      page.locator('meta[name="robots"][content="noindex, nofollow"]'),
    ).toHaveCount(1);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Lời mời vào sổ quỹ chung' }),
    ).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('PWA manifest.webmanifest and Service Worker sw.js serve valid assets', async ({
    request,
  }) => {
    const manifestRes = await request.get('/manifest.webmanifest');
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as {
      name?: string;
      short_name?: string;
      icons?: Array<{ src: string }>;
    };
    expect(manifest.name).toBeTruthy();
    expect(Array.isArray(manifest.icons) && manifest.icons.length > 0).toBe(true);

    const swRes = await request.get('/sw.js');
    expect(swRes.status()).toBe(200);
    const swBody = await swRes.text();
    expect(swBody.length).toBeGreaterThan(100);
  });

  test('Local-First empty directory renders balanced mobile/desktop layout and quick-start preset selection', async ({
    page,
  }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/*googleapis.com/**', (route) => route.abort());
    await page.route('**/*firebaseio.com/**', (route) => route.abort());

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /Dùng ngay trên máy/i }).first().click();

    await expect(
      page.getByRole('heading', { level: 2, name: 'Chưa có quỹ nào' }),
    ).toBeVisible();

    if (testInfo.project.name === 'mobile') {
      await page.setViewportSize({ width: 360, height: 800 });
      await expect(page.locator('header').getByText('Your Funds, One Place')).toBeHidden();
      await expect(page.locator('button[aria-label*="chế độ riêng tư"]')).toHaveCount(0);

      const createBtn = page.locator('main').getByRole('button', { name: 'Tạo quỹ mới', exact: true });
      const restoreBtn = page
        .locator('main')
        .getByRole('button', { name: 'Khôi phục tệp sao lưu', exact: true });
      const createBox = await createBtn.boundingBox();
      const restoreBox = await restoreBtn.boundingBox();
      expect(createBox).not.toBeNull();
      expect(restoreBox).not.toBeNull();
      expect(Math.abs((createBox?.width ?? 0) - (restoreBox?.width ?? 0))).toBeLessThanOrEqual(2);

      const syncSentenceBox = await page
        .locator('main')
        .getByText('Bạn có thể đồng bộ Google bất cứ lúc nào.')
        .boundingBox();
      expect(syncSentenceBox).not.toBeNull();
      expect(syncSentenceBox?.height ?? 99).toBeLessThan(28);
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    await page.locator('main').getByRole('button', { name: /Quỹ cá nhân/i }).click();
    await expect(page.getByRole('button', { name: /Quỹ cá nhân/i, pressed: true })).toBeVisible();
    await page.getByRole('button', { name: 'Đóng' }).click();

    await page.locator('main').getByRole('button', { name: /Về trang giới thiệu/i }).click();
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: 'Một nơi duy nhất cho mọi quỹ chung, quỹ nhóm và chi tiêu.',
      }),
    ).toBeVisible();

    await page.getByRole('button', { name: /Dùng ngay trên máy/i }).first().click();
    await expect(
      page.getByRole('heading', { level: 2, name: 'Chưa có quỹ nào' }),
    ).toBeVisible();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: 'Một nơi duy nhất cho mọi quỹ chung, quỹ nhóm và chi tiêu.',
      }),
    ).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
