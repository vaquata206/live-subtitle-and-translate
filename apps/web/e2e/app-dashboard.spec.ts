import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const baseURL = 'http://localhost:3011';

async function signIn(page: Page, token: string | undefined) {
  if (!token) throw new Error('The PR7 e2e session fixture was not initialized.');
  await page.context().addCookies([{ name: 'lst_web_session', value: token, url: baseURL }]);
}

async function expectNoAccessibilityViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

test.describe('PR7 app dashboard and shell', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, process.env.E2E_PR7_USER_TOKEN);
  });

  test('user sees own real usage, locked features, and no role administration', async ({ page }) => {
    await page.goto('/app');

    await expect(page.getByRole('heading', { name: 'Tổng quan hoạt động' })).toBeVisible();
    await expect(page.getByText('Tài khoản của bạn')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Quản lý vai trò và người dùng' })).toHaveCount(0);
    await expect(page.getByText('75 giây đã xử lý')).toBeVisible();
    await expect(page.getByText('37', { exact: true })).toBeVisible();
    await expect(page.getByText('Chưa có hoạt động được ghi nhận trong kỳ này.')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Phát cuộc họp lên web' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Nâng cấp' })).toHaveCount(4);
    await expect(page.getByRole('link', { name: 'Vai trò và người dùng' })).toHaveCount(0);
  });

  test('admin sees all-account usage, unlimited entitlement status, and permitted navigation', async ({ page }) => {
    await signIn(page, process.env.E2E_PR7_ADMIN_TOKEN);
    await page.goto('/app');

    await expect(page.getByText('Toàn hệ thống')).toBeVisible();
    await expect(page.getByText('150 giây đã xử lý')).toBeVisible();
    await expect(page.getByText('53', { exact: true })).toBeVisible();
    await expect(page.getByText('Không giới hạn cho quản trị viên')).toBeVisible();
    await expect(page.getByText('Không giới hạn').first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Vai trò và người dùng' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Nâng cấp' })).toHaveCount(0);
  });

  test('meetings use the metadata API and remain owner-scoped for users', async ({ page }) => {
    await page.goto('/app/meetings');

    await expect(page.getByRole('heading', { name: 'Cuộc họp' })).toBeVisible();
    await expect(page.getByText('Synthetic PR7 owner meeting')).toBeVisible();
    await expect(page.getByText('Synthetic PR7 other meeting')).toHaveCount(0);
    await expect(page.getByText('Synthetic PR7 admin meeting')).toHaveCount(0);
    await expect(page.getByText('Đang diễn ra')).toBeVisible();
  });

  test('dashboard announces loading, empty, and recoverable error states', async ({ page }) => {
    let releaseMetrics: (() => void) | undefined;
    await page.route('**/api/metrics?*', async (route) => {
      await new Promise<void>((resolve) => {
        releaseMetrics = resolve;
      });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          scope: 'own',
          timezone: 'UTC',
          range: { startDate: '2026-01-01', endDate: '2026-01-31' },
          metrics: { sttSeconds: 0, sttMinutes: 0, llmTokens: 0, meetingCount: 0 },
        }),
      });
    });

    await page.goto('/app');
    await expect(page.getByRole('status').filter({ hasText: 'Đang tải số liệu' })).toBeVisible();
    if (!releaseMetrics) throw new Error('The metrics request did not start.');
    releaseMetrics();
    await expect(page.getByText('Chưa có hoạt động được ghi nhận trong kỳ này.')).toBeVisible();

    await page.unroute('**/api/metrics?*');
    let requestCount = 0;
    await page.route('**/api/metrics?*', async (route) => {
      requestCount += 1;
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'failed' }) });
    });
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('Không tải được số liệu.');
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect.poll(() => requestCount).toBeGreaterThan(1);
  });

  test('mobile drawer supports keyboard close and restores focus', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/app');
    const toggle = page.locator('button[aria-controls="app-navigation"]');
    await expectNoAccessibilityViolations(page);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expectNoAccessibilityViolations(page);
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    ).toBeLessThanOrEqual(0);
  });

  test('dashboard and meeting list have no dead internal destinations and meet WCAG 2.2 AA', async ({ page }) => {
    await page.goto('/app');
    const dashboardLinks = await page
      .locator('a[href]')
      .evaluateAll((anchors) => anchors.map((anchor) => anchor.getAttribute('href') ?? ''));
    for (const href of dashboardLinks) {
      const target = new URL(href, baseURL);
      const response = await page.request.get(`${target.pathname}${target.search}`);
      expect(response.status(), `Destination ${href} should respond`).toBeLessThan(400);
    }
    await expectNoAccessibilityViolations(page);

    await page.goto('/app/meetings');
    await expectNoAccessibilityViolations(page);
  });
});
