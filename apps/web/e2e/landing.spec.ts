import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/public/meetings/abcdefghijklmnop/status', (route) => route.fulfill({ status: 204 }));
});

test('checking a meeting shows an accessible waiting state', async ({ page }) => {
  let releaseStatus = () => {};
  const pending = new Promise<void>((resolve) => {
    releaseStatus = resolve;
  });
  await page.route('**/api/public/meetings/abcdefghijklmnop/status', async (route) => {
    await pending;
    await route.fulfill({ status: 410 });
  });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/m/abcdefghijklmnop');
    await expect(page.getByRole('status')).toContainText('Đang kiểm tra cuộc họp…');
    await expect(page.getByLabel('Mã truy cập riêng')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  } finally {
    releaseStatus();
  }
  await expect(page.getByRole('heading', { name: 'Cuộc họp đã kết thúc' })).toBeVisible();
});

test('ended meetings show no PIN form or meeting content', async ({ page }) => {
  let contentRequests = 0;
  await page.route('**/api/public/meetings/abcdefghijklmnop/status', (route) => route.fulfill({ status: 410 }));
  await page.route('**/api/public/meetings/abcdefghijklmnop/content', (route) => {
    contentRequests++;
    return route.abort();
  });
  await page.goto('/m/abcdefghijklmnop');
  await expect(page.getByRole('heading', { name: 'Cuộc họp đã kết thúc' })).toBeVisible();
  await expect(page.getByLabel('Mã truy cập riêng')).toHaveCount(0);
  expect(contentRequests).toBe(0);
  await expect(page.getByRole('link', { name: 'Về trang chủ', exact: true })).toHaveAttribute('href', '/');
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole('heading', { name: 'Cuộc họp đã kết thúc' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
});

test('status failures are explicit and retryable', async ({ page }) => {
  let status = 500;
  await page.route('**/api/public/meetings/abcdefghijklmnop/status', (route) => route.fulfill({ status }));
  await page.goto('/m/abcdefghijklmnop');
  await expect(page.getByRole('heading', { name: 'Không thể kiểm tra cuộc họp' })).toBeVisible();
  await expect(page.getByLabel('Mã truy cập riêng')).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  status = 204;
  await page.getByRole('button', { name: 'Thử lại' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Mã truy cập riêng')).toBeVisible();
});

test('viewer detects a meeting ending while submitting the PIN', async ({ page }) => {
  let ended = false;
  await page.route('**/api/public/meetings/abcdefghijklmnop/status', (route) =>
    route.fulfill({ status: ended ? 410 : 204 }),
  );
  await page.route('**/api/public/meetings/abcdefghijklmnop/content', (route) => {
    ended = true;
    return route.fulfill({ status: 404 });
  });
  await page.goto('/m/abcdefghijklmnop');
  await page.getByLabel('Mã truy cập riêng').fill('123456');
  await page.getByRole('button', { name: 'Mở cuộc họp' }).click();
  await expect(page.getByRole('heading', { name: 'Cuộc họp đã kết thúc' })).toBeVisible();
  await expect(page.getByLabel('Mã truy cập riêng')).toHaveCount(0);
});

test('viewer keeps the PIN and shows the verification result after a pending request', async ({ page }) => {
  let releaseContent = () => {};
  const pending = new Promise<void>((resolve) => {
    releaseContent = resolve;
  });
  await page.route('**/api/public/meetings/abcdefghijklmnop/content', async (route) => {
    await pending;
    await route.fulfill({ status: 403 });
  });
  try {
    await page.goto('/m/abcdefghijklmnop');
    await page.getByLabel('Mã truy cập riêng').fill('123456');
    await page.getByRole('button', { name: 'Mở cuộc họp' }).click();
    await expect(page.getByRole('button', { name: 'Đang kiểm tra…' })).toBeDisabled();
  } finally {
    releaseContent();
  }
  await expect(page.getByRole('status')).toHaveText('Mã truy cập không hợp lệ hoặc liên kết đã hết hạn.');
  await expect(page.getByLabel('Mã truy cập riêng')).toHaveValue('123456');
  await expect(page.getByRole('button', { name: 'Mở cuộc họp' })).toBeEnabled();
});

test('public viewer keeps the PIN while waiting for the user to enter it', async ({ page }) => {
  let navigations = 0;
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigations++;
  });
  await page.goto('/m/abcdefghijklmnop');
  await page.getByLabel('Mã truy cập riêng').fill('123456');
  await page.waitForTimeout(5000);
  await expect(page.getByLabel('Mã truy cập riêng')).toHaveValue('123456');
  expect(navigations).toBe(1);
});

test('public viewer handles an empty server error and can retry', async ({ page }) => {
  let requests = 0;
  let streamRequests = 0;
  await page.route('**/api/public/meetings/abcdefghijklmnop/content', async (route) => {
    requests += 1;
    if (requests === 1) {
      await route.fulfill({ status: 500, body: '' });
      return;
    }
    await route.fulfill({
      json: {
        meeting: {
          id: '00000000-0000-4000-8000-000000000001',
          title: 'Synthetic viewer meeting',
          status: 'live',
          startedAt: '2026-01-01T00:00:00.000Z',
          endedAt: null,
        },
        segments: [{ id: 'segment-1', speaker: null, startMs: 0, text: 'Synthetic viewer content' }],
        translations: [],
        summary: null,
        grantToken: 'a'.repeat(43),
        grantExpiresAt: '2099-01-01T00:00:00.000Z',
      },
    });
  });
  await page.route('**/v1/viewer/**/stream**', (route) => {
    streamRequests++;
    return route.fulfill({
      status: 200,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'authorization, accept',
        'access-control-allow-methods': 'GET, OPTIONS',
        'content-type': 'text/event-stream',
      },
      body: '',
    });
  });
  await page.goto('/m/abcdefghijklmnop');
  await page.getByLabel('Mã truy cập riêng').fill('123456');
  await page.getByRole('button', { name: 'Mở cuộc họp' }).click();
  await expect(page.getByRole('status')).toHaveText('Không thể tải cuộc họp. Vui lòng thử lại sau.');
  await page.getByRole('button', { name: 'Mở cuộc họp' }).click();
  await expect(page.getByText('Synthetic viewer content')).toBeVisible();
  const reconnect = page.getByRole('button', { name: 'Kết nối lại' });
  await expect(reconnect).toBeVisible();
  const previousRequests = streamRequests;
  await reconnect.click();
  await expect.poll(() => streamRequests).toBeGreaterThan(previousRequests);
  await expect(page.getByText('Synthetic viewer content')).toBeVisible();
});

test('viewer reconnects automatically and replaces provisional content with a committed snapshot', async ({ page }) => {
  const meeting = {
    id: '00000000-0000-4000-8000-000000000001',
    title: 'Synthetic viewer meeting',
    status: 'live',
    startedAt: '2026-01-01T00:00:00.000Z',
    endedAt: null,
  };
  await page.route('**/api/public/meetings/abcdefghijklmnop/content', (route) =>
    route.fulfill({
      json: {
        meeting,
        speakers: {},
        segments: [],
        translations: [],
        summary: null,
        grantToken: 'a'.repeat(43),
        grantExpiresAt: '2099-01-01T00:00:00.000Z',
      },
    }),
  );
  await page.addInitScript(() => {
    const fetchOriginal = window.fetch.bind(window);
    const requestCursors: Array<string | null> = [];
    Object.assign(window, { viewerConnections: 0 });
    Object.assign(window, { viewerRequestCursors: requestCursors });
    window.fetch = async (input, init) => {
      if (typeof input !== 'string' || !input.includes('/v1/viewer/')) return fetchOriginal(input, init);
      Reflect.set(window, 'viewerConnections', Number(Reflect.get(window, 'viewerConnections')) + 1);
      requestCursors.push(new Headers(init?.headers).get('Last-Event-ID'));
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          Object.assign(window, {
            viewerPush: (event: unknown, id?: string) =>
              controller.enqueue(
                new TextEncoder().encode(`${id === undefined ? '' : `id: ${id}\n`}data: ${JSON.stringify(event)}\n\n`),
              ),
            viewerClose: () => controller.close(),
          });
        },
      });
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    };
  });
  const push = (event: unknown, id?: string) =>
    page.evaluate(({ value, eventId }) => Reflect.get(window, 'viewerPush')(value, eventId), {
      value: event,
      eventId: id,
    });
  await page.goto('/m/abcdefghijklmnop');
  await page.getByLabel('Mã truy cập riêng').fill('123456');
  await page.getByRole('button', { name: 'Mở cuộc họp' }).click();
  await expect.poll(() => page.evaluate(() => Number(Reflect.get(window, 'viewerConnections')))).toBeGreaterThan(0);
  await expect(page.getByRole('status').locator('svg')).toBeVisible();
  await push({ type: 'snapshot', watermark: 1, meeting, segments: [], translations: [] });
  const committedSegment = {
    type: 'segment',
    seq: 2,
    segment: { id: 'durable', speaker: null, start: 2, end: 3, text: 'Synthetic durable' },
  };
  await push(committedSegment, '2');
  await push(committedSegment, '2');
  await expect(page.getByText('Synthetic durable')).toHaveCount(1);
  const committedTranslation = { type: 'translation', id: 'durable', lang: 'vi', text: 'Synthetic translation' };
  await push(committedTranslation, '2');
  await push(committedTranslation, '2');
  await expect(page.getByText('Synthetic translation')).toHaveCount(1);
  await push({ type: 'speakers', names: { 0: 'Synthetic durable speaker' } }, '2');
  await push({
    type: 'segment',
    seq: 3,
    segment: { id: 'pending', speaker: null, start: 0, end: 1, text: 'Synthetic provisional' },
  });
  await expect(page.getByText('Synthetic provisional')).toBeVisible();
  await push({ type: 'share.lifecycle', action: 'paused', revision: 1, at: 1, afterSeq: 2 }, 'lifecycle:1');
  const connections = await page.evaluate(() => Number(Reflect.get(window, 'viewerConnections')));
  await page.evaluate(() => Reflect.get(window, 'viewerClose')());
  await expect
    .poll(() => page.evaluate(() => Number(Reflect.get(window, 'viewerConnections'))))
    .toBeGreaterThan(connections);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const cursors: Array<string | null> = Reflect.get(window, 'viewerRequestCursors');
        return cursors[cursors.length - 1];
      }),
    )
    .toBe('2');
  await push({
    type: 'snapshot',
    watermark: 3,
    meeting,
    segments: [{ id: 'saved', seq: 3, speaker: null, startMs: 3000, endMs: 4000, text: 'Synthetic committed' }],
    translations: [],
  });
  await expect(page.getByText('Synthetic committed')).toBeVisible();
  await expect(page.getByText('Synthetic provisional')).toHaveCount(0);
});

test('viewer stops retrying after the server rejects an expired grant', async ({ page }) => {
  await page.route('**/api/public/meetings/abcdefghijklmnop/content', (route) =>
    route.fulfill({
      json: {
        meeting: {
          id: '00000000-0000-4000-8000-000000000001',
          title: 'Synthetic viewer meeting',
          status: 'live',
          startedAt: '2026-01-01T00:00:00.000Z',
          endedAt: null,
        },
        segments: [],
        translations: [],
        summary: null,
        grantToken: 'a'.repeat(43),
        grantExpiresAt: '2099-01-01T00:00:00.000Z',
      },
    }),
  );
  let streamRequests = 0;
  await page.route('**/v1/viewer/**/stream**', (route) => {
    streamRequests++;
    return route.fulfill({ status: 403, json: { error: 'invalid_grant' } });
  });
  await page.goto('/m/abcdefghijklmnop');
  await page.getByLabel('Mã truy cập riêng').fill('123456');
  await page.getByRole('button', { name: 'Mở cuộc họp' }).click();
  await expect(page.getByRole('status')).toContainText('Quyền xem không còn hiệu lực');
  await expect(page.getByRole('button', { name: 'Kết nối lại' })).toHaveCount(0);
  const attemptsAfterDenial = streamRequests;
  await page.waitForTimeout(1_200);
  expect(streamRequests).toBe(attemptsAfterDenial);
});

test('public viewer filters its timeline and displays meeting activity and status', async ({ page }) => {
  const meeting = {
    id: '00000000-0000-4000-8000-000000000001',
    title: 'Synthetic viewer meeting',
    status: 'live',
    startedAt: '2026-01-01T00:00:00.000Z',
    endedAt: null,
  };
  await page.route('**/api/public/meetings/abcdefghijklmnop/content', (route) =>
    route.fulfill({
      json: {
        meeting,
        hostName: 'Synthetic host',
        speakers: { 0: 'Synthetic speaker' },
        segments: [{ id: 'first', seq: 1, speaker: 0, startMs: 2000, text: 'Synthetic original' }],
        translations: [{ segmentId: 'first', lang: 'vi', text: 'Bản dịch mẫu' }],
        summary: { liveText: 'Tóm tắt mẫu', minutes: { title: 'Tóm tắt cuộc họp', summary: 'Bản tóm tắt đã lưu' } },
        grantToken: 'a'.repeat(43),
        grantExpiresAt: '2099-01-01T00:00:00.000Z',
      },
    }),
  );
  await page.addInitScript(() => {
    const fetchOriginal = window.fetch.bind(window);
    const protocols: string[] = [];
    Object.assign(window, { viewerProtocols: protocols });
    window.fetch = async (input, init) => {
      if (typeof input !== 'string' || !input.includes('/v1/viewer/')) return fetchOriginal(input, init);
      const protocol = new URL(input).searchParams.get('protocol') ?? '';
      protocols.push(protocol);
      if (protocol !== '3') return Response.json({ error: 'invalid_query' }, { status: 400 });
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          Object.assign(window, {
            viewerPush: (event: unknown) =>
              controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)),
            viewerClose: () => controller.close(),
          });
        },
      });
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    };
  });
  const push = (event: unknown) => page.evaluate((value) => Reflect.get(window, 'viewerPush')(value), event);
  await page.goto('/m/abcdefghijklmnop');
  await page.getByLabel('Mã truy cập riêng').fill('123456');
  await page.getByRole('button', { name: 'Mở cuộc họp' }).click();
  await expect(page.getByText('Synthetic original')).toBeVisible();
  const meetingInfo = page.getByRole('region', { name: 'Thông tin cuộc họp' });
  await expect(meetingInfo).toContainText('Synthetic host');
  await expect(meetingInfo).toContainText('Chưa có dữ liệu');
  await expect(page.getByRole('region', { name: 'Tóm tắt & Biên bản' })).toContainText('Tóm tắt mẫu');
  await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, 'viewerPush'))).toBe('function');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const protocols: string[] = Reflect.get(window, 'viewerProtocols');
        return protocols.length > 0 && protocols.every((protocol) => protocol === '3');
      }),
    )
    .toBe(true);
  await push({
    type: 'snapshot',
    meeting,
    shareStatus: 'active',
    speakers: { 0: 'Synthetic speaker' },
    segments: [{ id: 'first', seq: 1, speaker: 0, startMs: 2000, endMs: 3000, text: 'Synthetic original' }],
    translations: [{ segmentId: 'first', lang: 'vi', text: 'Bản dịch mẫu' }],
    summary: { liveText: 'Tóm tắt từ snapshot', liveLang: 'vi', minutes: null },
  });
  await expect(page.getByRole('status')).toContainText('Đang nhận nội dung trực tiếp');
  await expect(page.getByRole('region', { name: 'Tóm tắt & Biên bản' })).toContainText('Tóm tắt từ snapshot');
  await expect(page.getByRole('region', { name: 'Tóm tắt & Biên bản' })).not.toContainText('Tóm tắt mẫu');
  await push({ type: 'viewers', count: 3 });
  await expect(meetingInfo).toContainText('3 kết nối');
  await push({ type: 'summary', text: 'Tóm tắt mới', lang: 'vi' });
  await expect(page.getByRole('region', { name: 'Tóm tắt & Biên bản' })).toContainText('Tóm tắt mới');
  await push({ type: 'interim', speaker: 0, text: '' });
  await expect(meetingInfo).not.toContainText('Đang nói');
  await push({ type: 'speakers', names: { 0: '', 1: 'Synthetic second speaker' } });
  await expect(meetingInfo).toContainText('Speaker 1');
  await expect(meetingInfo.getByRole('listitem')).toHaveCount(2);
  await push({
    type: 'segment',
    seq: 3,
    segment: { id: 'second', speaker: 1, start: 65, end: 66, text: 'Synthetic later caption' },
  });
  await push({ type: 'translation', id: 'second', lang: 'vi', text: 'Synthetic later caption' });
  await expect(page.getByText('00:01:05')).toBeVisible();
  await expect(meetingInfo).not.toContainText('Đang nói');
  await page.getByLabel('Chế độ xem').selectOption('original');
  await expect(page.getByText('Bản dịch mẫu')).toHaveCount(0);
  await page.getByLabel('Chế độ xem').selectOption('translation');
  await expect(page.getByText('Synthetic original')).toHaveCount(0);
  await expect(page.getByText('Bản dịch mẫu')).toBeVisible();
  await expect(page.getByText('Synthetic later caption')).toBeVisible();
  await page.getByLabel('Chế độ xem').selectOption('bilingual');
  await page.getByLabel('Tìm nội dung').fill('Bản dịch mẫu');
  await expect(page.getByText('Synthetic original')).toBeVisible();
  await expect(page.getByText('Synthetic later caption')).toHaveCount(0);
  await page.getByLabel('Tìm nội dung').fill('');
  await page.getByLabel('Người nói', { exact: true }).selectOption('1');
  await expect(page.getByText('Synthetic original')).toHaveCount(0);
  await expect(page.getByText('Synthetic later caption')).toBeVisible();
  await page.getByLabel('Tìm nội dung').fill('không tìm thấy');
  await expect(page.getByText('Không tìm thấy nội dung phù hợp')).toBeVisible();
  await page.getByLabel('Tìm nội dung').fill('');
  await page.getByLabel('Người nói', { exact: true }).selectOption('all');
  await push({ type: 'interim', speaker: 0, text: '' });
  await expect(meetingInfo).not.toContainText('Đang nói');
  await push({ type: 'share.lifecycle', action: 'paused', revision: 1, at: 1, afterSeq: 1 });
  await expect(page.getByRole('status')).toContainText('Chia sẻ đã tạm dừng');
  await push({ type: 'interim', speaker: 0, text: '' });
  await expect(meetingInfo).not.toContainText('Đang nói');
  await push({ type: 'share.lifecycle', action: 'resumed', revision: 2, at: 2, afterSeq: 1 });
  await push({ type: 'share.lifecycle', action: 'resumed', revision: 2, at: 2, afterSeq: 1 });
  const scroller = page.getByRole('region', { name: 'Nội dung phụ đề' });
  await expect(scroller.getByText('Chia sẻ đã tiếp tục')).toBeVisible();
  await expect(scroller.getByText('Chia sẻ đã tiếp tục')).toHaveCount(1);
  const timeline = await scroller.locator('li').allTextContents();
  expect(timeline.findIndex((item) => item.includes('Synthetic original'))).toBeLessThan(
    timeline.findIndex((item) => item.includes('Chia sẻ đã tạm dừng')),
  );
  expect(timeline.findIndex((item) => item.includes('Chia sẻ đã tiếp tục'))).toBeLessThan(
    timeline.findIndex((item) => item.includes('Synthetic later caption')),
  );
  await expect(page.getByRole('heading', { name: 'Hoạt động chia sẻ' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Người đang nói' })).toHaveCount(0);
  await push({ type: 'interim', speaker: 0, text: '' });
  await expect(meetingInfo).not.toContainText('Đang nói');
  await page.evaluate(() => {
    for (let index = 0; index < 30; index++) {
      Reflect.get(
        window,
        'viewerPush',
      )({
        type: 'segment',
        segment: { id: `scroll-${index}`, speaker: 0, start: 100 + index, end: 101 + index, text: `Caption ${index}` },
      });
    }
  });
  await expect(page.getByText('Caption 29', { exact: true })).toBeVisible();
  await expect
    .poll(() => scroller.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight))
    .toBeLessThanOrEqual(1);
  await scroller.evaluate((element) => {
    element.scrollTop = 0;
  });
  const jump = page.getByRole('button', { name: 'Đến mới nhất' });
  await expect(jump).toBeVisible();
  await jump.focus();
  await page.keyboard.press('End');
  await expect
    .poll(() => scroller.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight))
    .toBeLessThanOrEqual(1);
  await expect(page.getByRole('button', { name: 'Đang theo dõi' })).toBeVisible();
  await scroller.evaluate((element) => {
    element.scrollTop = 0;
  });
  await expect(jump).toBeVisible();
  await push({
    type: 'segment',
    segment: { id: 'scroll-later', speaker: 0, start: 200, end: 201, text: 'Latest caption' },
  });
  await expect(page.getByText('Latest caption')).toHaveCount(1);
  expect(await scroller.evaluate((element) => element.scrollTop)).toBe(0);
  await jump.click();
  await expect
    .poll(() => scroller.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight))
    .toBeLessThanOrEqual(1);
  await expect(jump).toHaveCount(0);
  await push({ type: 'status', status: 'ended' });
  await page.evaluate(() => Reflect.get(window, 'viewerClose')());
  await expect(page.getByRole('status')).toContainText('Cuộc họp đã kết thúc');
  await expect(meetingInfo).not.toContainText('Đang nói');
  await expect(page.getByText('Latest caption')).toHaveCount(1);

  await page.getByLabel('Tìm nội dung').fill('Caption 29');
  await page.getByLabel('Người nói', { exact: true }).selectOption('0');
  await page.getByLabel('Chế độ xem').selectOption('original');
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(page.getByRole('separator', { name: 'Điều chỉnh kích thước hai phần' })).toHaveCount(0);
  await expect(page.getByLabel('Tìm nội dung')).toHaveValue('Caption 29');
  await expect(page.getByLabel('Người nói', { exact: true })).toHaveValue('0');
  await expect(page.getByLabel('Chế độ xem')).toHaveValue('original');
  await page.getByLabel('Tìm nội dung').fill('');
  await page.getByLabel('Người nói', { exact: true }).selectOption('all');
  await page.getByLabel('Chế độ xem').selectOption('bilingual');

  await page.setViewportSize({ width: 1440, height: 900 });
  const conversation = page.getByRole('region', { name: 'Nội dung cuộc trò chuyện' });
  const separator = page.getByRole('separator', { name: 'Điều chỉnh kích thước hai phần' });
  await expect(separator).toBeVisible();
  const originalWidth = (await conversation.boundingBox())!.width;
  await separator.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await conversation.boundingBox())!.width).toBeLessThan(originalWidth);
  const keyboardWidth = (await conversation.boundingBox())!.width;
  const handle = (await separator.boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 20);
  await page.mouse.down();
  await page.mouse.move(handle.x - 100, handle.y + 20, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await conversation.boundingBox())!.width).toBeLessThan(keyboardWidth);
  const tags = meetingInfo.getByRole('list', { name: 'Danh sách người nói' }).getByRole('listitem');
  const firstTag = (await tags.nth(0).boundingBox())!;
  const secondTag = (await tags.nth(1).boundingBox())!;
  expect(firstTag.y).toBe(secondTag.y);
  expect(secondTag.x).toBeGreaterThan(firstTag.x);

  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    if (width < 1024) await expect(separator).toHaveCount(0);
    else await expect(separator).toBeVisible();
    const conversation = await page.getByRole('region', { name: 'Nội dung cuộc trò chuyện' }).boundingBox();
    const aside = await page.getByRole('complementary', { name: 'Thông tin cuộc họp' }).boundingBox();
    expect(conversation).not.toBeNull();
    expect(aside).not.toBeNull();
    if (conversation && aside) {
      if (width > 1024) expect(aside.x).toBeGreaterThan(conversation.x + conversation.width);
      else expect(aside.y).toBeGreaterThan(conversation.y + conversation.height);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
});

test.describe('Landing', () => {
  const runtimeErrors = new WeakMap<object, string[]>();

  test.beforeEach(async ({ page }) => {
    const errors: string[] = [];
    runtimeErrors.set(page, errors);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.goto('/');
    await page.waitForLoadState('networkidle');
  });

  test.afterEach(async ({ page }) => {
    expect(runtimeErrors.get(page), 'No page or console errors').toEqual([]);
  });

  test('Landing - required sections and internal anchor destinations exist', async ({ page }) => {
    await expect(page).toHaveTitle(/Live Subtitles/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);

    for (const id of ['trai-nghiem', 'tinh-nang', 'cach-dung', 'goi-cuoc', 'cau-hoi', 'cai-dat']) {
      await test.step(`Section #${id} is named and linked`, async () => {
        const section = page.locator(`section[id="${id}"]`);
        await expect(section).toHaveCount(1);
        await expect(section).toHaveAccessibleName(/\S/);
        await expect(section.getByRole('heading', { level: 2 })).toHaveCount(1);
        expect(await page.locator(`a[href="#${id}"]`).count()).toBeGreaterThan(0);
      });
    }

    const destinations = await page
      .locator('a[href^="#"]')
      .evaluateAll((anchors) => anchors.map((anchor) => anchor.getAttribute('href')?.slice(1) ?? ''));
    expect(destinations.length).toBeGreaterThan(0);
    for (const id of new Set(destinations)) {
      expect(id, 'No placeholder anchors').not.toBe('');
      await expect(page.locator(`[id="${id}"]`)).toHaveCount(1);
    }
  });

  test('Landing - install CTAs use real instructions, not fake auth or checkout', async ({ page }) => {
    const installLinks = page.getByRole('link', { name: /cài tiện ích/i });
    expect(await installLinks.count()).toBeGreaterThan(1);
    for (const link of await installLinks.all()) {
      await expect(link).toHaveAttribute('href', '#cai-dat');
    }
    await page.getByRole('navigation').getByRole('link', { name: 'Cài tiện ích', exact: true }).click();
    await expect(page).toHaveURL(/#cai-dat$/);
    const installation = page.locator('#cai-dat');
    await expect(installation.getByRole('heading', { level: 3 })).toHaveCount(4);
    await expect(installation.getByRole('link', { name: /kho mã nguồn trên GitHub/i })).toHaveAttribute(
      'href',
      /^https:\/\/github\.com\/vaquata206\/live-subtitle-and-translate$/,
    );

    await expect(page.getByRole('link', { name: /đăng nhập|đăng ký|mua ngay|thanh toán/i })).toHaveCount(0);
    const hrefs = await page
      .getByRole('link')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
    expect(hrefs.filter((href) => /(?:login|signin|signup|checkout|pricing\/buy)/i.test(href))).toEqual([]);
    await expect(page.getByRole('form')).toHaveCount(0);
  });

  test('Landing - three demo plans clearly disclose unavailable server features', async ({ page }) => {
    const pricing = page.locator('#goi-cuoc');
    await expect(pricing.getByRole('article')).toHaveCount(3);
    await expect(pricing.getByText(/minh họa, chưa áp dụng thanh toán/i)).toHaveCount(1);
    for (const name of ['Cá nhân', 'Chuyên nghiệp', 'Nhóm']) {
      const plan = pricing.getByRole('article', { name, exact: true });
      await expect(plan.getByRole('heading', { name, exact: true })).toHaveCount(1);
      expect(
        await plan
          .getByRole('listitem')
          .filter({ hasText: /quyền lợi máy chủ.*sắp có/i })
          .count(),
      ).toBeGreaterThan(0);
      await expect(plan.getByRole('link')).toHaveAttribute('href', /^#(?:cai-dat|cau-hoi)$/);
    }
    const upcoming = page.getByRole('complementary', { name: /Chia sẻ lên web/ });
    await expect(upcoming.getByText('Sắp ra mắt', { exact: true })).toHaveCount(1);
    await expect(upcoming).toContainText(/chưa khả dụng/i);
  });

  test('Landing - mobile menu supports keyboard Escape and restores trigger focus', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const navigation = page.getByRole('navigation', { name: 'Điều hướng chính' });
    const menu = navigation.getByText('Mục lục', { exact: true });
    const disclosure = navigation.getByRole('group');
    const featureLink = navigation.getByRole('link', { name: 'Tính năng', exact: true }).last();
    await menu.focus();
    await page.keyboard.press('Enter');
    await expect(disclosure).toHaveAttribute('open', '');
    await page.keyboard.press('Tab');
    await expect(featureLink).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(disclosure).not.toHaveAttribute('open');
    await expect(menu).toBeFocused();

    await menu.press('Space');
    await expect(disclosure).toHaveAttribute('open', '');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#tinh-nang$/);
    await expect(disclosure).not.toHaveAttribute('open');
    await expect(featureLink).toBeHidden();
  });

  test('Landing - each FAQ opens and closes using Enter and Space', async ({ page }) => {
    const questions = page.locator('#cau-hoi').getByRole('group');
    await expect(questions).toHaveCount(6);
    for (const question of await questions.all()) {
      const summary = question.locator('summary');
      const answer = question.getByRole('paragraph');
      await summary.focus();
      await page.keyboard.press('Enter');
      await expect(question).toHaveAttribute('open', '');
      await expect(answer).toBeVisible();
      await page.keyboard.press('Space');
      await expect(question).not.toHaveAttribute('open');
      await expect(answer).toBeHidden();
      await expect(summary).toBeFocused();
    }
  });

  test('Landing - first Tab reveals skip link and activation focuses main', async ({ page }) => {
    await page.keyboard.press('Tab');
    const skipLink = page.getByRole('link', { name: 'Chuyển đến nội dung chính' });
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#main-content$/);
    await expect(page.getByRole('main')).toBeFocused();
  });

  test('Landing - English source captions have English language semantics', async ({ page }) => {
    const preview = page.locator('#trai-nghiem');
    await expect(preview.getByRole('heading', { level: 3, name: /Weekly product sync/i })).toHaveAttribute(
      'lang',
      'en',
    );
    const captions = preview.getByRole('article');
    await expect(captions).toHaveCount(2);
    for (const caption of await captions.all()) {
      const paragraphs = caption.getByRole('paragraph');
      await expect(paragraphs).toHaveCount(2);
      await expect(paragraphs.first()).not.toBeEmpty();
      expect(await paragraphs.first().evaluate((element) => element.closest('[lang]')?.getAttribute('lang'))).toBe(
        'en',
      );
      await expect(paragraphs.last()).toHaveAttribute('lang', 'vi');
    }
  });

  test('Landing - meeting artwork and finite animation respect reduced motion', async ({ page }) => {
    const artwork = page.locator('#trai-nghiem .meeting-illustration');
    await expect(artwork).toHaveCount(1);
    await expect(artwork).toHaveAttribute('aria-hidden', 'true');
    const signal = page.locator('.product-preview-signal span');
    await expect(signal).toHaveCount(16);
    for (const element of await signal.all()) {
      expect(await element.evaluate((node) => getComputedStyle(node).animationName)).toBe('none');
    }

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const animation = await signal.first().evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        name: style.animationName,
        iterations: Number(style.animationIterationCount),
        duration: style.animationDuration,
      };
    });
    expect(animation.name).toBe('preview-signal');
    expect(animation.iterations).toBe(4);
    expect(parseFloat(animation.duration) * animation.iterations).toBeLessThan(5);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await signal.first().evaluate((node) => getComputedStyle(node).animationName)).toBe('none');
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const width of [320, 390, 768, 1440]) {
      test(`Landing - no overflow at ${width}px in ${theme} with reduced motion`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page
          .locator('html')
          .evaluate((element, dark) => element.classList.toggle('dark', dark), theme === 'dark');
        expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
        expect(await page.locator('html').evaluate((element) => element.classList.contains('dark'))).toBe(
          theme === 'dark',
        );
        await expect
          .poll(() =>
            page.evaluate(() => {
              const root = document.documentElement;
              return Math.max(root.scrollWidth, document.body.scrollWidth) - root.clientWidth;
            }),
          )
          .toBeLessThanOrEqual(0);
        expect(await page.locator('html').evaluate((element) => getComputedStyle(element).scrollBehavior)).toBe('auto');
        await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
      });
    }

    for (const width of [390, 1440]) {
      test(`Landing - WCAG 2.2 AA at ${width}px in ${theme}`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page
          .locator('html')
          .evaluate((element, dark) => element.classList.toggle('dark', dark), theme === 'dark');
        const audit = async (state: string) => {
          const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
            .analyze();
          await testInfo.attach(`axe-${state}`, {
            body: JSON.stringify(results, null, 2),
            contentType: 'application/json',
          });
          expect(results.violations, `WCAG violations with ${state}`).toEqual([]);
        };
        await audit('closed-disclosures');
        if (width < 768) {
          await page.getByRole('navigation').getByText('Mục lục', { exact: true }).click();
        }
        for (const summary of await page.locator('#cau-hoi summary').all()) {
          await summary.click();
        }
        await audit('open-disclosures');
      });
    }
  }
});
