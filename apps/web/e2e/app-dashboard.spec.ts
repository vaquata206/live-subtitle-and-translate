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
    await expect(page.getByRole('heading', { name: 'Kết nối extension' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Cuộc họp' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Tạo token đồng bộ' })).toHaveCount(0);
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
    await expect(page.getByRole('tab', { name: 'Đang diễn ra' })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('tab', { name: 'Đã kết thúc' }).click();
    await expect(page.getByRole('link', { name: 'Synthetic expired owner meeting' })).toBeVisible();
    await expect(page.getByText('Synthetic PR7 other meeting')).toHaveCount(0);
  });

  test('owner detail shows real subtitles, translations and minutes and denies expired history', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/app/meetings');
    await page.getByRole('link', { name: 'Synthetic PR7 owner meeting' }).click();
    await expect(page.getByRole('heading', { name: 'Thông tin cuộc họp' })).toBeVisible();
    await expect(page.getByText('Synthetic subtitle')).toBeVisible();
    await expect(page.getByText('Synthetic translation')).toBeVisible();
    await expect(page.getByText('Synthetic decision')).toBeVisible();
    await expect(page.getByText('Synthetic action')).toBeVisible();
    await expectNoAccessibilityViolations(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(
      0,
    );
    const id = page.url().split('/').pop();
    const metadata = await page.request.get(`/api/meetings/${id}`);
    expect(metadata.status()).toBe(200);
    expect(await metadata.text()).not.toMatch(/Synthetic subtitle|Synthetic translation|Synthetic summary/);

    await page.getByRole('link', { name: 'Quay lại cuộc họp' }).click();
    await page.getByRole('tab', { name: 'Đã kết thúc' }).click();
    await page.getByRole('link', { name: 'Synthetic expired owner meeting' }).click();
    await expect(page.getByText(/hết thời hạn lưu trữ/)).toBeVisible();
    await expect(page.getByText('Synthetic subtitle')).toHaveCount(0);
  });

  test('admin reads own history but creates immutable server PINs only for live meetings', async ({ page }) => {
    await signIn(page, process.env.E2E_PR7_ADMIN_TOKEN);
    await page.goto('/app/meetings');
    await page.getByRole('link', { name: 'Synthetic PR7 owner meeting' }).click();
    await expect(page.getByText('Bạn chỉ có thể xem thông tin của cuộc họp này.')).toBeVisible();
    const otherId = page.url().split('/').pop();
    expect((await page.request.get(`/api/meetings/${otherId}/content`)).status()).toBe(403);
    await expect(page.getByText('Synthetic subtitle')).toHaveCount(0);

    await page.getByRole('link', { name: 'Quay lại cuộc họp' }).click();
    await page.getByRole('tab', { name: 'Đã kết thúc' }).click();
    await page.getByRole('link', { name: 'Synthetic old admin meeting' }).click();
    await expect(page.getByText('Synthetic subtitle')).toBeVisible();
    await expect(page.getByText('Synthetic summary')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Tạo hoặc lấy lại chia sẻ' })).toHaveCount(0);
    const endedId = page.url().split('/').pop();
    expect((await page.request.put(`/api/meetings/${endedId}/share`, { data: {} })).status()).toBe(409);

    await page.goto('/app/meetings');
    await page.getByRole('link', { name: 'Synthetic PR7 admin meeting' }).click();
    const shareSection = page.getByRole('region', { name: 'Chia sẻ cuộc họp' });
    await expect(shareSection).toBeVisible();
    await expect(shareSection.locator('input')).toHaveCount(0);
    const liveId = page.url().split('/').pop();
    const created = page.waitForResponse(
      (response) => response.url().endsWith(`/api/meetings/${liveId}/share`) && response.request().method() === 'PUT',
    );
    await page.getByRole('button', { name: 'Tạo hoặc lấy lại chia sẻ' }).click();
    const canonical = (await (await created).json()) as { meetingId: string; slug: string; pin: string };
    expect(canonical.pin).toMatch(/^\d{6}$/);
    const wrongPin = canonical.pin === '000000' ? '111111' : '000000';
    const shareLink = page.getByRole('link', { name: /^\/m\// });
    await expect(shareLink).toBeVisible();
    await expectNoAccessibilityViolations(page);
    await shareLink.click();
    await page.getByLabel('Mã truy cập riêng').fill(wrongPin);
    await page.getByRole('button', { name: 'Mở cuộc họp' }).click();
    await expect(page.getByText(/Mã truy cập không hợp lệ/)).toBeVisible();
    await page.getByLabel('Mã truy cập riêng').fill(canonical.pin);
    await page.getByRole('button', { name: 'Mở cuộc họp' }).click();
    await expect(page.getByText('Synthetic subtitle')).toBeVisible();

    const retry = await page.request.put(`/api/meetings/${liveId}/share`, { data: {} });
    expect(retry.status()).toBe(200);
    expect(await retry.json()).toEqual(canonical);
    expect((await page.request.put(`/api/meetings/${liveId}/share`, { data: { legacyPin: wrongPin } })).status()).toBe(
      400,
    );
    expect((await page.request.put(`/api/meetings/${liveId}/share`, { data: { pin: wrongPin } })).status()).toBe(400);
  });

  test('custom roles do not bypass retention', async ({ page }) => {
    await signIn(page, process.env.E2E_PR8_CUSTOM_TOKEN);
    await page.goto('/app/meetings');
    await page.getByRole('tab', { name: 'Đã kết thúc' }).click();
    await page.getByRole('link', { name: 'Synthetic old custom meeting' }).click();
    await expect(page.getByText(/hết thời hạn lưu trữ/)).toBeVisible();
  });

  test('admin meeting tabs use all-owner metadata and the selected server status', async ({ page }) => {
    await signIn(page, process.env.E2E_PR7_ADMIN_TOKEN);
    await page.goto('/app/meetings');
    await expect(page.getByText('Synthetic PR7 owner meeting')).toBeVisible();
    await expect(page.getByText('Synthetic PR7 admin meeting')).toBeVisible();
    await expect(page.getByText('Synthetic PR7 other meeting')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Đã kết thúc' }).click();
    await expect(page.getByText('Synthetic PR7 other meeting')).toBeVisible();
    await expect(page.getByText('Synthetic PR7 owner meeting')).toHaveCount(0);
  });

  test('meeting tabs and pagination send server filters and support keyboard navigation', async ({ page }) => {
    const queries: string[] = [];
    await page.route('**/api/meetings?*', async (route) => {
      const url = new URL(route.request().url());
      queries.push(url.search);
      const status = url.searchParams.get('status');
      const offset = Number(url.searchParams.get('offset'));
      const count = status === 'live' && offset === 0 ? 21 : 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          meetings: Array.from({ length: count }, (_, index) => ({
            id: `${status}-${offset + index}`,
            title: `Synthetic ${status} ${offset + index}`,
            platform: null,
            status,
            startedAt: '2026-01-01T00:00:00.000Z',
            endedAt: null,
          })),
        }),
      });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/app/meetings');
    await expect(page.getByText('Synthetic live 0')).toBeVisible();
    await expect(page.getByText('Synthetic live 20')).toHaveCount(0);
    await page.getByRole('button', { name: 'Trang sau' }).click();
    await expect(page.getByText('Synthetic live 20')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Trang sau' })).toBeDisabled();
    expect(queries).toContain('?status=live&limit=21&offset=20');

    const liveTab = page.getByRole('tab', { name: 'Đang diễn ra' });
    await liveTab.focus();
    await page.keyboard.press('ArrowRight');
    const endedTab = page.getByRole('tab', { name: 'Đã kết thúc' });
    await expect(endedTab).toBeFocused();
    await expect(endedTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('Synthetic ended 0')).toBeVisible();
    expect(queries).toContain('?status=ended&limit=21&offset=0');
    await expectNoAccessibilityViolations(page);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    ).toBeLessThanOrEqual(0);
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
    await expect.poll(() => Boolean(releaseMetrics)).toBe(true);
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
    await expect(page.getByRole('alert').filter({ hasText: 'Không tải được số liệu.' })).toBeVisible();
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
