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

  test('admin user list pages through non-deleted accounts', async ({ page }) => {
    await signIn(page, process.env.E2E_PR7_ADMIN_TOKEN);
    await page.route('**/api/admin/roles', async (route) => {
      await route.fulfill({ json: { roles: [], permissionCatalog: {} } });
    });
    await page.route('**/api/admin/roles/assignable', async (route) => {
      await route.fulfill({ json: { roles: [] } });
    });
    const requests: Array<{ offset: number; search: string }> = [];
    await page.route('**/api/admin/users**', async (route) => {
      const { offset, search } = route.request().postDataJSON() as { offset: number; search: string };
      requests.push({ offset, search });
      if (search) {
        await route.fulfill({
          json: {
            users: [
              {
                id: '00000000-0000-4000-8000-000000000026',
                name: 'Synthetic user 26',
                email: 'user26@example.test',
                roleId: null,
                roleName: null,
                isCurrentUser: false,
              },
            ],
            totalCount: 1,
            canAssignRole: false,
            canManageAccount: false,
          },
        });
        return;
      }
      const users =
        offset === 0
          ? Array.from({ length: 25 }, (_, index) => ({
              id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
              name: `Synthetic user ${index + 1}`,
              email: `user${index + 1}@example.test`,
              roleId: null,
              roleName: null,
              isCurrentUser: false,
              status: index === 0 ? 'locked' : 'active',
              authMethods: index === 0 ? ['google'] : ['password'],
            }))
          : [
              {
                id: '00000000-0000-4000-8000-000000000026',
                name: 'Synthetic user 26',
                email: 'user26@example.test',
                roleId: null,
                roleName: null,
                isCurrentUser: false,
              },
            ];
      await route.fulfill({
        json: { users, totalCount: 26, canAssignRole: false, canManageAccount: false },
      });
    });

    await page.goto('/app/admin/roles');
    await page.getByRole('tab', { name: /Người dùng/ }).click();
    await expect(page.getByRole('button', { name: 'Trang sau' })).toBeEnabled();
    const firstUser = page.getByRole('button', { name: /^Xem chi tiết Synthetic user 1 user1@/ });
    const secondUser = page.getByRole('button', { name: /^Xem chi tiết Synthetic user 2 user2@/ });
    await expect(firstUser).toHaveAccessibleName(/Google Đã khóa$/);
    await expect(secondUser).toHaveAccessibleName(/Đang hoạt động$/);
    await expect(firstUser.getByText('Google', { exact: true })).toBeVisible();
    await expect(secondUser.getByText('Google', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Trang sau' }).click();

    await expect(page.getByRole('heading', { name: 'Synthetic user 26' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Xem chi tiết Synthetic user 26' })).toHaveAccessibleName(
      /Không rõ trạng thái$/,
    );
    await expect(page.getByText('Trang 2 / 2', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Trang trước' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Trang sau' })).toBeDisabled();
    expect(requests).toContainEqual({ offset: 25, search: '' });
    await page.getByLabel('Tìm người dùng').fill('user26@example.test');
    await expect(page.getByText('user26@example.test', { exact: true })).toBeVisible();
    await expect(page.getByText('Trang 1 / 1', { exact: true })).toBeVisible();
    expect(requests).toContainEqual({ offset: 0, search: 'user26@example.test' });
    const accessibility = await new AxeBuilder({ page }).include('nav[aria-label="Phân trang người dùng"]').analyze();
    expect(accessibility.violations).toEqual([]);
    await page.setViewportSize({ width: 390, height: 700 });
    await page.getByLabel('Tìm người dùng').focus();
    await expect(page.getByLabel('Tìm người dùng')).toBeFocused();
    await expect(page.getByText('user26@example.test', { exact: true })).toBeVisible();
    const mobileAccessibility = await new AxeBuilder({ page })
      .include('nav[aria-label="Phân trang người dùng"]')
      .analyze();
    expect(mobileAccessibility.violations).toEqual([]);
  });

  test('user list shows accessible skeletons on initial load and retains rows during refresh', async ({ page }) => {
    await signIn(page, process.env.E2E_PR7_ADMIN_TOKEN);
    await page.setViewportSize({ width: 390, height: 760 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('**/api/admin/roles', async (route) => {
      await route.fulfill({ json: { roles: [], permissionCatalog: {} } });
    });
    await page.route('**/api/admin/roles/assignable', async (route) => {
      await route.fulfill({ json: { roles: [] } });
    });
    let releaseInitial = () => {};
    let releaseRefresh = () => {};
    const initialRequest = new Promise<void>((resolve) => {
      releaseInitial = resolve;
    });
    const refreshRequest = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    await page.route('**/api/admin/users**', async (route) => {
      const { search } = route.request().postDataJSON() as { search: string };
      await (search ? refreshRequest : initialRequest);
      await route.fulfill({
        json: {
          users: [
            {
              id: '00000000-0000-4000-8000-000000000030',
              name: 'Synthetic loading account',
              email: 'loading@example.test',
              roleId: null,
              roleName: null,
              isCurrentUser: false,
            },
          ],
          totalCount: 1,
          canAssignRole: false,
          canManageAccount: false,
        },
      });
    });

    await page.goto('/app/admin/roles');
    await page.getByRole('tab', { name: /Người dùng/ }).click();
    const status = page.getByRole('status').filter({ hasText: 'Đang tải danh sách người dùng' });
    const skeletons = page.locator('[aria-label="Danh sách người dùng"] [data-slot="skeleton"]');
    await expect(status).toHaveText('Đang tải danh sách người dùng');
    await expect(skeletons.first()).toBeVisible();
    await expect(skeletons.first()).toHaveCSS('animation-name', 'none');
    await expect(page.getByRole('heading', { name: 'Không tìm thấy người dùng' })).toHaveCount(0);
    const accessibility = await new AxeBuilder({ page }).include('[aria-label="Danh sách người dùng"]').analyze();
    expect(accessibility.violations).toEqual([]);

    releaseInitial();
    await expect(page.getByRole('button', { name: 'Xem chi tiết Synthetic loading account' })).toBeVisible();
    await expect(skeletons).toHaveCount(0);
    await page.getByLabel('Tìm người dùng').fill('loading');
    await expect(status).toHaveText('Đang tải danh sách người dùng');
    await expect(page.getByRole('button', { name: 'Xem chi tiết Synthetic loading account' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Trang sau' })).toBeDisabled();
    releaseRefresh();
    await expect(page.getByText('Trang 1 / 1')).toBeVisible();
  });

  test('admin selects account details by keyboard and manages account state responsively', async ({ page }) => {
    await signIn(page, process.env.E2E_PR7_ADMIN_TOKEN);
    const targetId = '00000000-0000-4000-8000-000000000027';
    const actions: string[] = [];
    let status: 'active' | 'locked' | 'deleted' = 'active';
    let releaseDetail = () => {};
    const detailReady = new Promise<void>((resolve) => {
      releaseDetail = resolve;
    });
    let releaseFailedDeletion = () => {};
    const failedDeletion = new Promise<void>((resolve) => {
      releaseFailedDeletion = resolve;
    });
    await page.route('**/api/admin/roles', async (route) => {
      await route.fulfill({ json: { roles: [], permissionCatalog: {} } });
    });
    await page.route('**/api/admin/roles/assignable', async (route) => {
      await route.fulfill({ json: { roles: [] } });
    });
    await page.route('**/api/admin/users**', async (route) => {
      const method = route.request().method();
      if (method === 'PATCH') {
        const { action } = route.request().postDataJSON() as { action: string };
        actions.push(action);
        if (action === 'lock' && actions.filter((entry) => entry === 'lock').length === 1) {
          await route.fulfill({ status: 409, json: { error: 'last_admin_required' } });
          return;
        }
        if (action === 'soft_delete' && actions.filter((entry) => entry === 'soft_delete').length === 1) {
          await failedDeletion;
          await route.fulfill({ status: 409, json: { error: 'last_admin_required' } });
          return;
        }
        status = action === 'lock' ? 'locked' : action === 'unlock' ? 'active' : 'deleted';
        await new Promise((resolve) => setTimeout(resolve, 120));
        await route.fulfill({ json: { ok: true, changed: true } });
        return;
      }
      if (method === 'GET') {
        await detailReady;
        await route.fulfill({
          json: {
            user: {
              name: 'Synthetic account',
              email: 'account@example.test',
              role: 'Điều phối',
              plan: null,
              status,
              createdAt: '2026-12-26T00:00:00.000Z',
              authMethods: ['google', 'password'],
            },
          },
        });
        return;
      }
      const users =
        status === 'deleted'
          ? []
          : [
              {
                id: targetId,
                name: 'Synthetic account',
                email: 'account@example.test',
                roleId: null,
                roleName: 'Điều phối',
                isCurrentUser: false,
                status,
                authMethods: ['google'],
              },
            ];
      await route.fulfill({
        json: { users, totalCount: users.length, canAssignRole: false, canManageAccount: true },
      });
    });

    await page.goto('/app/admin/roles');
    await page.getByRole('tab', { name: /Người dùng/ }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const selectAccount = page.getByRole('button', { name: 'Xem chi tiết Synthetic account' });
    await expect(selectAccount).toHaveAccessibleName(/Google Đang hoạt động$/);
    await expect(page.locator('[class*="userManagementLayout"]')).toHaveCSS('padding', '0px');
    const desktopRow = await selectAccount.boundingBox();
    await selectAccount.focus();
    await page.keyboard.press('Enter');
    const panel = page.locator('section[aria-labelledby="account-detail-title"]');
    const sheetPanel = page.locator('[data-slot="sheet-content"]');
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(sheetPanel).toBeVisible();
    await expect(sheetPanel.getByRole('status')).toHaveText('Đang tải chi tiết người dùng...');
    await expect(panel.locator('[data-slot="skeleton"]').first()).toBeVisible();
    releaseDetail();
    await expect(panel.getByText('account@example.test')).toBeVisible();
    await expect(panel.getByText('Chưa có gói đang hoạt động')).toBeVisible();
    await expect(panel.getByText('Điều phối', { exact: true })).toBeVisible();
    await expect(panel.getByText('Google, Mật khẩu', { exact: true })).toBeVisible();
    await expect(panel.locator('time')).toHaveAttribute('datetime', '2026-12-26T00:00:00.000Z');
    await expect
      .poll(async () => {
        const statusBox = await panel.getByText('Đang hoạt động', { exact: true }).boundingBox();
        const closeBox = await sheetPanel.getByRole('button', { name: 'Đóng' }).boundingBox();
        return statusBox && closeBox ? closeBox.x - (statusBox.x + statusBox.width) : -1;
      })
      .toBeGreaterThanOrEqual(0);

    const desktopPanel = await sheetPanel.boundingBox();
    if (!desktopRow || !desktopPanel) throw new Error('The selected account or detail panel is not visible.');
    expect(desktopPanel.x).toBeGreaterThan(desktopRow.x);
    const desktopAccessibility = await new AxeBuilder({ page }).include('[data-slot="sheet-content"]').analyze();
    expect(desktopAccessibility.violations).toEqual([]);

    await page.setViewportSize({ width: 390, height: 760 });
    const mobilePanel = await sheetPanel.boundingBox();
    if (!mobilePanel) throw new Error('The mobile account detail panel is not visible.');
    expect(mobilePanel.x + mobilePanel.width).toBeCloseTo(390, 0);
    await expect
      .poll(async () => {
        const statusBox = await panel.getByText('Đang hoạt động', { exact: true }).boundingBox();
        const closeBox = await sheetPanel.getByRole('button', { name: 'Đóng' }).boundingBox();
        return statusBox && closeBox ? closeBox.x - (statusBox.x + statusBox.width) : -1;
      })
      .toBeGreaterThanOrEqual(0);
    const mobileAccessibility = await new AxeBuilder({ page }).include('[data-slot="sheet-content"]').analyze();
    expect(mobileAccessibility.violations).toEqual([]);
    await expect(sheetPanel).toHaveCSS('animation-name', 'none');

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await selectAccount.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(panel.getByText('account@example.test')).toBeVisible();

    await panel.getByRole('button', { name: 'Khóa người dùng' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('Hệ thống phải luôn còn ít nhất một quản trị viên.').first()).toBeVisible();
    await selectAccount.click();
    await panel.getByRole('button', { name: 'Khóa người dùng' }).click();
    await expect(panel.getByText('Đã khóa', { exact: true })).toBeVisible();
    await expect(page.locator(`[id="user-status-${targetId}"]`)).toHaveText('Đã khóa');
    await expect(panel.getByRole('button', { name: 'Mở khóa' })).toBeVisible();
    await panel.getByRole('button', { name: 'Mở khóa' }).click();
    await expect(panel.getByText('Đang hoạt động', { exact: true })).toBeVisible();
    await expect(page.locator(`[id="user-status-${targetId}"]`)).toHaveText('Đang hoạt động');

    await panel.getByRole('button', { name: 'Xóa', exact: true }).click();
    const confirmation = page.getByRole('alertdialog');
    await expect(confirmation).toContainText('sẽ không thể đăng nhập');
    await expect(confirmation).toContainText('Không thể khôi phục người dùng qua giao diện');
    await expect(confirmation).not.toContainText(/xóa mềm|dữ liệu liên quan/i);
    const confirmDelete = confirmation.getByRole('button', { name: 'Xóa người dùng' });
    await confirmDelete.click();
    await expect(confirmation.getByRole('button', { name: 'Đang xóa...' })).toBeDisabled();
    await expect(confirmation.getByRole('button', { name: 'Hủy' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(confirmation).toBeVisible();
    releaseFailedDeletion();
    await expect(confirmation).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('Hệ thống phải luôn còn ít nhất một quản trị viên.').first()).toBeVisible();
    await selectAccount.click();
    await panel.getByRole('button', { name: 'Xóa', exact: true }).click();
    await confirmDelete.click();
    await expect(page.getByRole('heading', { name: 'Không tìm thấy người dùng' })).toBeVisible();
    await expect(page.getByText('Đã xóa người dùng.')).toBeVisible();
    await expect(page.getByRole('button', { name: /khôi phục/i })).toHaveCount(0);
    expect(actions).toEqual(['lock', 'lock', 'unlock', 'soft_delete', 'soft_delete']);
  });

  test('account detail denial and missing management permission stay explicit', async ({ page }) => {
    await signIn(page, process.env.E2E_PR7_ADMIN_TOKEN);
    const targetId = '00000000-0000-4000-8000-000000000028';
    let denyDetail = true;
    await page.route('**/api/admin/roles', async (route) => {
      await route.fulfill({ json: { roles: [], permissionCatalog: {} } });
    });
    await page.route('**/api/admin/roles/assignable', async (route) => {
      await route.fulfill({ json: { roles: [] } });
    });
    await page.route('**/api/admin/users**', async (route) => {
      if (route.request().method() === 'GET') {
        if (denyDetail) {
          await route.fulfill({ status: 403, json: { error: 'forbidden' } });
          return;
        }
        await route.fulfill({
          json: {
            user: {
              name: 'Synthetic denied account',
              email: 'denied@example.test',
              role: 'Người dùng',
              plan: null,
              status: 'active',
              createdAt: '2026-12-26T00:00:00.000Z',
            },
          },
        });
        return;
      }
      await route.fulfill({
        json: {
          users: [
            {
              id: targetId,
              name: 'Synthetic denied account',
              email: 'denied@example.test',
              roleId: null,
              roleName: 'Người dùng',
              isCurrentUser: false,
            },
          ],
          totalCount: 1,
          canAssignRole: false,
          canManageAccount: false,
        },
      });
    });

    await page.goto('/app/admin/roles');
    await page.getByRole('tab', { name: /Người dùng/ }).click();
    const userRowSelection = page.getByRole('button', { name: 'Xem chi tiết Synthetic denied account' });
    const userRowBox = await userRowSelection.boundingBox();
    const roleSelectorBox = await page.getByLabel('Vai trò của Synthetic denied account').boundingBox();
    if (!userRowBox || !roleSelectorBox) throw new Error('The account row or role selector is not visible.');
    await page.mouse.click(roleSelectorBox.x - 8, userRowBox.y + userRowBox.height / 2);
    const panel = page.locator('section[aria-labelledby="account-detail-title"]');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('Người dùng chưa được cấp quyền thực hiện thao tác này.')).toBeVisible();
    denyDetail = false;
    await userRowSelection.click();
    await expect(panel.getByText('Bạn chưa có quyền quản lý trạng thái người dùng.')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Khóa người dùng' })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Xóa', exact: true })).toHaveCount(0);
  });

  test('current account controls explain and prevent self lock or deletion', async ({ page }) => {
    await signIn(page, process.env.E2E_PR7_ADMIN_TOKEN);
    const targetId = '00000000-0000-4000-8000-000000000029';
    let mutationCount = 0;
    await page.route('**/api/admin/roles', async (route) => {
      await route.fulfill({ json: { roles: [], permissionCatalog: {} } });
    });
    await page.route('**/api/admin/roles/assignable', async (route) => {
      await route.fulfill({ json: { roles: [] } });
    });
    await page.route('**/api/admin/users**', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          json: {
            user: {
              name: 'Synthetic current account',
              email: 'current@example.test',
              role: 'Quản trị viên',
              plan: 'Synthetic plan',
              status: 'active',
              createdAt: '2026-12-26T00:00:00.000Z',
            },
          },
        });
        return;
      }
      if (route.request().method() === 'PATCH') mutationCount += 1;
      await route.fulfill({
        json: {
          users: [
            {
              id: targetId,
              name: 'Synthetic current account',
              email: 'current@example.test',
              roleId: null,
              roleName: 'Quản trị viên',
              isCurrentUser: true,
            },
          ],
          totalCount: 1,
          canAssignRole: false,
          canManageAccount: true,
        },
      });
    });

    await page.goto('/app/admin/roles');
    await page.getByRole('tab', { name: /Người dùng/ }).click();
    await page.getByRole('button', { name: 'Xem chi tiết Synthetic current account' }).click();
    const panel = page.locator('section[aria-labelledby="account-detail-title"]');
    await expect(panel.getByText('Bạn không thể tự khóa hoặc xóa chính mình.')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Khóa người dùng' })).toBeDisabled();
    await expect(panel.getByRole('button', { name: 'Xóa', exact: true })).toBeDisabled();
    expect(mutationCount).toBe(0);
    const accessibility = await new AxeBuilder({ page })
      .include('section[aria-labelledby="account-detail-title"]')
      .analyze();
    expect(accessibility.violations).toEqual([]);
  });

  test('role dialog keeps its actions visible while its permission list scrolls', async ({ page }) => {
    await signIn(page, process.env.E2E_PR7_ADMIN_TOKEN);
    const permissionCatalog = Object.fromEntries(
      Array.from({ length: 24 }, (_, index) => [`test.permission.${index}`, 'Synthetic permission']),
    );
    let submissions = 0;
    await page.route('**/api/admin/roles', async (route) => {
      if (route.request().method() === 'POST') {
        submissions += 1;
        await route.fulfill({ status: 400, json: { error: 'invalid_input' } });
        return;
      }
      await route.fulfill({ json: { roles: [], permissionCatalog } });
    });

    await page.goto('/app/admin/roles');
    for (const viewport of [
      { width: 1280, height: 720 },
      { width: 390, height: 600 },
    ]) {
      await page.setViewportSize(viewport);
      await page.getByRole('button', { name: 'Tạo vai trò' }).click();
      const dialog = page.getByRole('dialog', { name: 'Tạo vai trò' });
      const cancel = dialog.getByRole('button', { name: 'Hủy' });
      const submit = dialog.getByRole('button', { name: 'Tạo vai trò' });
      await expect(cancel).toBeVisible();
      await expect(submit).toBeVisible();
      const dialogBox = await dialog.boundingBox();
      for (const button of [cancel, submit]) {
        const box = await button.boundingBox();
        if (!dialogBox || !box) throw new Error('The dialog or its actions are not visible.');
        expect(box.y).toBeGreaterThanOrEqual(dialogBox.y);
        expect(box.y + box.height).toBeLessThanOrEqual(Math.min(dialogBox.y + dialogBox.height, viewport.height));
      }
      await dialog.getByLabel('test.permission.23').check();
      await dialog.getByLabel('Tên vai trò').fill('Synthetic role');
      const expectedSubmissions = submissions + 1;
      await submit.click();
      await expect.poll(() => submissions).toBe(expectedSubmissions);
      await expect(cancel).toBeEnabled();
      await cancel.click();
      await expect(dialog).toBeHidden();
    }
    expect(submissions).toBe(2);
  });

  test('delete role dialog aligns its content and actions on desktop and mobile', async ({ page }) => {
    await signIn(page, process.env.E2E_PR7_ADMIN_TOKEN);
    const roleName = `Vai trò ${'x'.repeat(60)}`;
    await page.route('**/api/admin/roles', async (route) => {
      await route.fulfill({
        json: {
          roles: [{ id: 'synthetic-role', name: roleName, systemKey: null, permissions: [], assignedUsers: 0 }],
          permissionCatalog: {},
        },
      });
    });

    await page.goto('/app/admin/roles');
    for (const viewport of [
      { width: 1280, height: 720 },
      { width: 320, height: 600 },
    ]) {
      await page.setViewportSize(viewport);
      await page.getByRole('button', { name: `Xóa vai trò ${roleName}` }).click();
      const dialog = page.getByRole('alertdialog', { name: 'Xóa vai trò?' });
      const icon = dialog.locator('[data-slot="alert-dialog-media"]');
      const title = dialog.getByRole('heading', { name: 'Xóa vai trò?' });
      const description = dialog.getByText(/sẽ bị xóa khỏi hệ thống/);
      await expect
        .poll(async () => {
          const titleBox = await title.boundingBox();
          const descriptionBox = await description.boundingBox();
          return titleBox && descriptionBox ? Math.abs(titleBox.x - descriptionBox.x) : Infinity;
        })
        .toBeLessThan(1);
      const dialogBox = await dialog.boundingBox();
      const iconBox = await icon.boundingBox();
      const titleBox = await title.boundingBox();
      const descriptionBox = await description.boundingBox();
      if (!dialogBox || !iconBox || !titleBox || !descriptionBox) {
        throw new Error('The delete confirmation dialog is not visible.');
      }
      expect(iconBox.x + iconBox.width).toBeLessThanOrEqual(titleBox.x);
      expect(descriptionBox.x + descriptionBox.width).toBeLessThanOrEqual(dialogBox.x + dialogBox.width);
      for (const button of [
        dialog.getByRole('button', { name: 'Hủy' }),
        dialog.getByRole('button', { name: 'Xóa vai trò' }),
      ]) {
        await expect(button).toBeVisible();
        const box = await button.boundingBox();
        if (!box) throw new Error('A delete confirmation action is not visible.');
        expect(box.y + box.height).toBeLessThanOrEqual(Math.min(dialogBox.y + dialogBox.height, viewport.height));
      }
      const accessibility = await new AxeBuilder({ page }).include('[role="alertdialog"]').analyze();
      expect(accessibility.violations).toEqual([]);
      await dialog.getByRole('button', { name: 'Hủy' }).click();
      await expect(dialog).toBeHidden();
    }
  });

  test('dashboard displays live meetings and allows retrying a failed request', async ({ page }) => {
    let responsePhase: 'server-error' | 'invalid-response' | 'success' = 'server-error';
    const attempts = { 'server-error': 0, 'invalid-response': 0, success: 0 };
    await page.route('**/api/meetings?**', async (route) => {
      attempts[responsePhase] += 1;
      const params = new URL(route.request().url()).searchParams;
      expect(params.get('status')).toBe('live');
      expect(params.get('limit')).toBe('4');
      if (responsePhase === 'server-error') {
        await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
        return;
      }
      if (responsePhase === 'invalid-response') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          meetings: [
            {
              id: 'synthetic-meeting',
              title: 'Synthetic live meeting',
              platform: 'Meet',
              startedAt: '2026-01-01T00:00:00.000Z',
            },
          ],
        }),
      });
    });

    await page.goto('/app');
    const section = page.getByRole('region', { name: 'Cuộc họp đang diễn ra' });
    await expect(section.getByRole('alert')).toContainText('Không tải được danh sách cuộc họp.');
    responsePhase = 'invalid-response';
    await section.getByRole('button', { name: 'Thử lại' }).click();
    await expect(section.getByRole('alert')).toContainText('Dữ liệu cuộc họp nhận được không hợp lệ.');
    responsePhase = 'success';
    await section.getByRole('button', { name: 'Thử lại' }).click();
    await expect(section.getByRole('link', { name: 'Synthetic live meeting' })).toHaveAttribute(
      'href',
      '/app/meetings/synthetic-meeting',
    );
    await expect(section.getByRole('table')).toBeVisible();
    const successAttempts = attempts.success;
    await section.getByRole('button', { name: 'Làm mới' }).click();
    await expect.poll(() => attempts.success).toBeGreaterThan(successAttempts);
    await expect(section.getByRole('link', { name: 'Synthetic live meeting' })).toBeVisible();
    expect(attempts['server-error']).toBeGreaterThanOrEqual(1);
    expect(attempts['invalid-response']).toBeGreaterThanOrEqual(1);
    expect(attempts.success).toBeGreaterThanOrEqual(2);
  });

  test('monthly account limits remain separate from the selected reporting period', async ({ page }) => {
    await page.goto('/app');
    const limits = page.getByRole('region', { name: 'Hạn mức gói' });
    await expect(limits).toContainText('Hạn mức tài khoản mỗi tháng, không phụ thuộc kỳ báo cáo.');
    await expect(limits.getByText('Phụ đề', { exact: true })).toBeVisible();
    await expect(limits.getByText('AI', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Khoảng ngày' }).click();
    await expect(limits).toBeVisible();
  });

  test('shared shell can skip navigation to page content', async ({ page }) => {
    await page.goto('/app');
    const skip = page.getByRole('link', { name: 'Bỏ qua đến nội dung chính' });
    await skip.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#workspace-content')).toBeFocused();
  });

  test('plan and permissions are available from the sidebar, including when it is collapsed', async ({ page }) => {
    await page.goto('/app');
    const planLink = page.getByRole('link', { name: /Gói hiện tại.*Xem quyền lợi/ });
    await expect(planLink).toBeVisible();
    await page.locator('button[aria-controls="app-navigation"]').click();
    await expect(planLink).toBeVisible();
    await planLink.click();

    await expect(page).toHaveURL(/\/app\/plan$/);
    await expect(page.getByRole('heading', { name: 'Gói và quyền' })).toBeVisible();
    await expect(planLink).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Tính năng', exact: true })).toBeVisible();
    const featuresTab = page.getByRole('tab', { name: 'Tính năng & hạn mức' });
    await featuresTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Quyền truy cập' })).toBeFocused();
    await expect(page.getByRole('heading', { name: 'Quyền truy cập' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Quyền theo phạm vi truy cập' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mua thêm gói' })).toHaveCount(0);
    await expect(page.getByText(/Chưa hỗ trợ thanh toán/)).toBeVisible();
    await expectNoAccessibilityViolations(page);
  });

  test('sidebar highlights the plan while the account area shows the custom role', async ({ page }) => {
    await signIn(page, process.env.E2E_PR8_CUSTOM_TOKEN);
    await page.goto('/app');
    const planLink = page.getByRole('link', { name: /Gói hiện tại.*Xem quyền lợi/ });
    await expect(planLink).toContainText('Gói hiện tại');
    await expect(planLink).toContainText('Chưa có gói đăng ký');
    await expect(planLink).not.toContainText('Vai trò');
    const account = page.locator('summary[aria-label^="Tài khoản:"]');
    await expect(account).toContainText('PR8 Test Role');
    await expect(account).toHaveAccessibleName('Tài khoản: PR8 Custom User PR8 Test Role');
    await page.locator('button[aria-controls="app-navigation"]').click();
    await expect(planLink).toHaveAccessibleName('Gói hiện tại Chưa có gói đăng ký Xem quyền lợi');
    await expect(planLink).toHaveAttribute('title', 'Gói hiện tại: Chưa có gói đăng ký');
    await account.click();
    await expect(page.locator('header').first().getByText('PR8 Test Role', { exact: true }).last()).toBeVisible();
    await expectNoAccessibilityViolations(page);
  });

  test('wide-screen header and content retain fixed gutters when the sidebar collapses', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 900 });
    await page.goto('/app');
    const content = page.locator('#workspace-content');
    const column = content.locator('..');
    const inner = page.locator('header').first().locator(':scope > div');

    async function expectAligned() {
      const columnBox = await column.boundingBox();
      const contentBox = await content.boundingBox();
      const innerBox = await inner.boundingBox();
      if (!columnBox || !contentBox || !innerBox) throw new Error('The shared workspace is not visible.');
      const sidebarBox = await page.locator('#app-navigation').boundingBox();
      if (!sidebarBox) throw new Error('The sidebar is not visible.');
      expect(Math.abs(columnBox.x - (sidebarBox.x + sidebarBox.width) - 8)).toBeLessThan(0.5);
      expect(Math.abs(1920 - columnBox.x - columnBox.width - 8)).toBeLessThan(0.5);
      for (const box of [contentBox, innerBox]) {
        expect(Math.abs(box.x - columnBox.x - 1)).toBeLessThan(0.5);
        expect(Math.abs(box.width - columnBox.width + 2)).toBeLessThan(0.5);
      }
      for (const element of [content, inner]) {
        await expect(element).toHaveCSS('padding-left', '20px');
        await expect(element).toHaveCSS('padding-right', '20px');
      }
    }

    await expectAligned();
    await page.locator('button[aria-controls="app-navigation"]').click();
    await expectAligned();
  });

  test('only the inset content scrolls while the header remains visible', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 650 });
    await page.goto('/app/plan');
    const header = page.locator('header').first();
    const content = page.locator('#workspace-content');
    const initial = await header.boundingBox();
    if (!initial) throw new Error('The shared header is not visible.');
    await content.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    expect(await content.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const after = await header.boundingBox();
    if (!after) throw new Error('The shared header is not visible after scrolling.');
    expect(Math.abs(after.y - initial.y)).toBeLessThan(0.5);
  });

  test('shared inset header keeps sign-out in the account menu', async ({ page }) => {
    await page.goto('/app');
    const header = page.locator('header').first();
    const headerBox = await header.boundingBox();
    const columnBox = await page.locator('#workspace-content').locator('..').boundingBox();
    expect(headerBox).not.toBeNull();
    expect(columnBox).not.toBeNull();
    if (!headerBox || !columnBox) throw new Error('The shared header or workspace is not visible.');
    expect(columnBox.y).toBe(8);
    expect(Math.abs(headerBox.y - columnBox.y - 1)).toBeLessThan(0.5);
    const headerInner = header.locator(':scope > div');
    const content = page.locator('#workspace-content');
    for (const element of [headerInner, content]) {
      await expect(element).toHaveCSS('padding-left', '20px');
      await expect(element).toHaveCSS('padding-right', '20px');
    }
    await expect(page.getByRole('button', { name: 'Tìm kiếm Sắp có' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Hướng dẫn sử dụng' })).toHaveAttribute('href', '/#cach-dung');

    const account = page.locator('summary[aria-label^="Tài khoản:"]');
    await account.focus();
    await page.keyboard.press('Enter');
    const signOut = page.getByRole('button', { name: 'Đăng xuất' });
    await expect(signOut).toBeVisible();
    await expect(signOut.locator('..')).toHaveAttribute('action', '/api/auth/signout');
    await expectNoAccessibilityViolations(page);
    await signOut.focus();
    await page.keyboard.press('Escape');
    await expect(signOut).toBeHidden();
    await expect(account).toBeFocused();
    await account.click();
    await expect(signOut).toBeVisible();
    await page.getByRole('heading', { name: 'Tổng quan hoạt động' }).click();
    await expect(signOut).toBeHidden();
  });

  test('tablet navigation switches between the drawer and desktop sidebar at the breakpoint', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto('/app');
    const toggle = page.locator('button[aria-controls="app-navigation"]');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();

    await page.setViewportSize({ width: 769, height: 900 });
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const columnBox = await page.locator('#workspace-content').locator('..').boundingBox();
    if (!columnBox) throw new Error('The shared workspace is not visible.');
    expect(columnBox.y).toBe(8);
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
    await page.keyboard.press('Tab');
    const panel = page.getByRole('tabpanel', { name: 'Đã kết thúc' });
    await expect(panel).toBeFocused();
    await expect(panel).toHaveCSS('outline-style', 'solid');
    await expect(panel).toHaveCSS('outline-width', '2px');
    expect(queries).toContain('?status=ended&limit=21&offset=0');
    await expectNoAccessibilityViolations(page);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    ).toBeLessThanOrEqual(0);
  });

  test('meeting filters and pagination retain the previous results only while loading', async ({ page }) => {
    let releasePage: (() => void) | undefined;
    let releaseDenied: (() => void) | undefined;
    await page.route('**/api/meetings?*', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      const status = params.get('status');
      const offset = Number(params.get('offset'));
      if (status === 'ended') {
        await new Promise<void>((resolve) => {
          releaseDenied = resolve;
        });
        await route.fulfill({ status: 403, contentType: 'application/json', body: '{}' });
        return;
      }
      if (offset > 0) {
        await new Promise<void>((resolve) => {
          releasePage = resolve;
        });
      }
      const count = offset === 0 ? 21 : 1;
      await route.fulfill({
        json: {
          meetings: Array.from({ length: count }, (_, index) => ({
            id: `live-${offset + index}`,
            title: `Synthetic live ${offset + index}`,
            platform: null,
            status: 'live',
            startedAt: '2026-01-01T00:00:00.000Z',
            endedAt: null,
          })),
        },
      });
    });

    await page.goto('/app/meetings');
    await expect(page.getByText('Synthetic live 0')).toBeVisible();
    await page.getByRole('button', { name: 'Trang sau' }).click();
    await expect.poll(() => Boolean(releasePage)).toBe(true);
    await expect(page.getByText('Synthetic live 0')).toBeVisible();
    await expect(page.getByRole('list').filter({ hasText: 'Synthetic live 0' })).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByText('Trang 1', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Trang sau' })).toBeDisabled();
    if (!releasePage) throw new Error('The next page request did not start.');
    releasePage();
    await expect(page.getByText('Synthetic live 20')).toBeVisible();
    await expect(page.getByText('Trang 2', { exact: true })).toBeVisible();

    await page.getByRole('tab', { name: 'Đã kết thúc' }).click();
    await expect.poll(() => Boolean(releaseDenied)).toBe(true);
    await expect(page.getByText('Synthetic live 20')).toBeVisible();
    if (!releaseDenied) throw new Error('The filtered request did not start.');
    releaseDenied();
    await expect(page.getByRole('tabpanel').getByRole('alert')).toContainText('Tài khoản chưa được cấp quyền');
    await expect(page.getByText('Synthetic live 20')).toHaveCount(0);
  });

  test('dashboard keeps the previous reporting period visible while updating', async ({ page }) => {
    let releaseUpdate: (() => void) | undefined;
    await page.route('**/api/metrics?*', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      const isUpdated = params.get('startDate') === '2026-02-01';
      if (params.get('startDate') === '2026-03-01') {
        await route.fulfill({ status: 403, json: {} });
        return;
      }
      if (isUpdated) {
        await new Promise<void>((resolve) => {
          releaseUpdate = resolve;
        });
      }
      await route.fulfill({
        json: {
          scope: 'own',
          timezone: 'UTC',
          range: isUpdated
            ? { startDate: '2026-02-01', endDate: '2026-02-28' }
            : { startDate: '2026-01-01', endDate: '2026-01-31' },
          metrics: { sttSeconds: isUpdated ? 150 : 75, sttMinutes: 1.25, llmTokens: 0, meetingCount: 0 },
        },
      });
    });

    await page.goto('/app');
    await expect(page.getByText('75 giây đã xử lý')).toBeVisible();
    await page.getByLabel('Chọn tháng báo cáo').fill('2026-02');
    await expect.poll(() => Boolean(releaseUpdate)).toBe(true);
    await expect(page.getByText('75 giây đã xử lý')).toBeVisible();
    await expect(page.locator('[aria-busy="true"]').filter({ hasText: '75 giây đã xử lý' })).toBeVisible();
    await expect(page.getByText('2026-01-01 – 2026-01-31')).toBeVisible();
    if (!releaseUpdate) throw new Error('The metrics update did not start.');
    releaseUpdate();
    await expect(page.getByText('150 giây đã xử lý')).toBeVisible();
    await expect(page.getByText('75 giây đã xử lý')).toHaveCount(0);
    await page.getByLabel('Chọn tháng báo cáo').fill('2026-03');
    await expect(page.getByRole('region', { name: 'Mức sử dụng' }).getByRole('alert')).toContainText(
      'Tài khoản chưa được cấp quyền',
    );
    await expect(page.getByText('150 giây đã xử lý')).toHaveCount(0);
  });

  test('navigation highlights the pending destination before the URL changes', async ({ page }) => {
    let releaseNavigation: (() => void) | undefined;
    let navigationRequested = false;
    const navigationGate = new Promise<void>((resolve) => {
      releaseNavigation = resolve;
    });
    await page.route('**/app/meetings?**', async (route) => {
      if (!new URL(route.request().url()).searchParams.has('_rsc')) {
        await route.continue();
        return;
      }
      navigationRequested = true;
      await navigationGate;
      await route.continue();
    });
    await page.goto('/app');
    const navigation = page.getByRole('navigation', { name: 'Không gian làm việc' });
    const destination = navigation.getByRole('link', { name: 'Cuộc họp' });
    const current = navigation.getByRole('link', { name: 'Tổng quan' });
    await destination.click();
    await expect.poll(() => navigationRequested).toBe(true);
    await expect(destination.locator('[data-navigation-pending]')).toBeAttached();
    await expect(current).toHaveAttribute('aria-current', 'page');
    await expect(destination).not.toHaveAttribute('aria-current', 'page');
    const colors = await Promise.all([
      destination.evaluate((element) => getComputedStyle(element).color),
      current.evaluate((element) => getComputedStyle(element).color),
    ]);
    expect(colors[0]).not.toBe(colors[1]);
    if (!releaseNavigation) throw new Error('The navigation request did not start.');
    releaseNavigation();
    await expect(page).toHaveURL(/\/app\/meetings$/);
    await expect(destination).toHaveAttribute('aria-current', 'page');
  });

  test('meeting loading skeleton stays inside the shared shell', async ({ page }) => {
    let releaseMeetings: (() => void) | undefined;
    await page.route('**/api/meetings?*', async (route) => {
      await new Promise<void>((resolve) => {
        releaseMeetings = resolve;
      });
      await route.fulfill({ json: { meetings: [] } });
    });
    await page.goto('/app/meetings');
    await expect(page.getByRole('heading', { name: 'Cuộc họp', exact: true })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Đang tải cuộc họp' })).toBeVisible();
    await expect(page.locator('#app-navigation')).toBeVisible();
    await expect(page.locator('header').first()).toBeVisible();
    await expect(page.locator('#workspace-content [data-slot="skeleton"]').first()).toHaveCSS('animation-name', 'none');
    await expect.poll(() => Boolean(releaseMeetings)).toBe(true);
    if (!releaseMeetings) throw new Error('The meetings request did not start.');
    releaseMeetings();
    await expect(page.getByText('Không có cuộc họp đang diễn ra.')).toBeVisible();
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
    await expect(page.getByRole('link', { name: /Gói hiện tại.*Xem quyền lợi/ })).toContainText('Chưa có gói đăng ký');
    await expectNoAccessibilityViolations(page);
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    ).toBeLessThanOrEqual(0);
    await toggle.click();
    await page.getByRole('link', { name: /Gói hiện tại.*Xem quyền lợi/ }).click();
    await expect(page).toHaveURL(/\/app\/plan$/);
    await expect(page.getByRole('heading', { name: 'Gói và quyền' })).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expectNoAccessibilityViolations(page);
  });

  test('desktop navigation can collapse and expand without losing its accessible links', async ({ page }) => {
    await page.goto('/app');
    const toggle = page.locator('button[aria-controls="app-navigation"]');
    const meetings = page.getByRole('link', { name: 'Cuộc họp' });

    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(meetings).toBeVisible();
    await expectNoAccessibilityViolations(page);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(meetings).toBeVisible();
    await meetings.click();
    await expect(page.locator('header').first().getByText('Cuộc họp', { exact: true })).toBeVisible();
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
