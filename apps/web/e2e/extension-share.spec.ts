import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const longSlug = 'shareviewabcdefghijklmnopabcdefghijklmnop';
const longPin = '123456789012';
const sessionId = 'synthetic-local-session';

async function mockExtension(page: Page, initialShare: 'active' | 'paused' | null = null) {
  await page.addInitScript(
    ({ initialShare, sessionId, longSlug, longPin }) => {
      const saved = (() => {
        try {
          return JSON.parse(sessionStorage.getItem('__shareTestState') ?? 'null') as {
            share: { slug: string; pin: string; status: 'active' | 'paused'; revision: number } | null;
            shareCalls: number;
            pauseCalls: number;
            resumeCalls: number;
            stopCalls: number;
            shareBehavior: string;
          } | null;
        } catch {
          return null;
        }
      })();
      const state = {
        share:
          saved?.share ?? (initialShare ? { slug: longSlug, pin: longPin, status: initialShare, revision: 1 } : null),
        capture: { status: 'listening', sessionId },
        shareCalls: saved?.shareCalls ?? 0,
        pauseCalls: saved?.pauseCalls ?? 0,
        resumeCalls: saved?.resumeCalls ?? 0,
        stopCalls: saved?.stopCalls ?? 0,
        shareBehavior: saved?.shareBehavior ?? 'success',
        pauseBehavior: 'success',
        resumeBehavior: 'success',
        copied: '',
        listeners: [] as Array<(message: unknown) => void>,
      };
      (window as unknown as { __shareTest: typeof state }).__shareTest = state;
      const persist = () =>
        sessionStorage.setItem(
          '__shareTestState',
          JSON.stringify({
            share: state.share,
            shareCalls: state.shareCalls,
            pauseCalls: state.pauseCalls,
            resumeCalls: state.resumeCalls,
            stopCalls: state.stopCalls,
            shareBehavior: state.shareBehavior,
          }),
        );
      (window as unknown as { __persistShareTest: () => void }).__persistShareTest = persist;
      persist();

      const localData: Record<string, unknown> = {
        extensionAuth: {
          accessToken: 'A'.repeat(43),
          expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          realtimeUrl: 'wss://realtime.example.test/v1/publish',
        },
        settings: {},
      };
      const sessionData: Record<string, unknown> = {
        captureState: state.capture,
      };

      const runtimeListener = {
        addListener(callback: (message: unknown) => void) {
          state.listeners.push(callback);
        },
      };
      const noopEvent = { addListener: () => undefined };

      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            state.copied = text;
          },
        },
      });

      (window as unknown as { __emitShareMessage: (message: unknown) => void }).__emitShareMessage = (message) =>
        state.listeners.forEach((listener) => listener(message));

      (globalThis as unknown as { chrome: unknown }).chrome = {
        permissions: { request: async () => true },
        runtime: {
          id: 'synthetic-extension',
          onMessage: runtimeListener,
          onStartup: noopEvent,
          sendMessage: async (message: { type: string }) => {
            const { type } = message;
            if (type === 'GET_STATE') {
              return {
                state: state.capture,
                session: {
                  id: sessionId,
                  title: 'Synthetic meeting',
                  startedAt: Date.now() - 10_000,
                  sourceLanguage: 'en',
                  targetLanguage: 'vi',
                  segmentCount: 0,
                  segments: [],
                  speakerNames: {},
                },
                share: state.share,
              };
            }
            if (type === 'LIST_SESSIONS') return { sessions: [] };
            if (type === 'GET_SESSION') {
              return {
                session: {
                  id: sessionId,
                  title: 'Synthetic meeting',
                  startedAt: Date.now() - 10_000,
                  sourceLanguage: 'en',
                  targetLanguage: 'vi',
                  segmentCount: 0,
                  segments: [],
                  speakerNames: {},
                },
                pendingShareEnd: false,
              };
            }
            if (type === 'SHARE_MEETING') {
              state.shareCalls++;
              if (state.shareBehavior === 'pending') return new Promise(() => undefined);
              state.share = { slug: longSlug, pin: longPin, status: 'active', revision: 1 };
              persist();
              return { ok: true, url: `http://127.0.0.1:4174/m/${longSlug}`, pin: longPin };
            }
            if (type === 'PAUSE_SHARE') {
              state.pauseCalls++;
              if (state.pauseBehavior === 'pending') return new Promise(() => undefined);
              state.share = state.share ? { ...state.share, status: 'paused', revision: 2 } : null;
              persist();
              return { ok: true, revision: 2 };
            }
            if (type === 'RESUME_SHARE') {
              state.resumeCalls++;
              if (state.resumeBehavior === 'pending') return new Promise(() => undefined);
              state.share = state.share ? { ...state.share, status: 'active', revision: 3 } : null;
              persist();
              return { ok: true, revision: 3 };
            }
            if (type === 'STOP_CAPTURE') {
              state.stopCalls++;
              state.capture = { status: 'stopped', sessionId };
              return { ok: true };
            }
            if (type === 'START_CAPTURE') {
              state.capture = { status: 'listening', sessionId };
              return { ok: true, sessionId };
            }
            return { ok: true };
          },
          openOptionsPage: () => undefined,
          getURL: (path: string) => `chrome-extension://synthetic-extension/${path}`,
          ContextType: { OFFSCREEN_DOCUMENT: 'offscreen' },
        },
        storage: {
          onChanged: { addListener: () => undefined },
          local: {
            get: async (key: string) => ({ [key]: localData[key] }),
            set: async (values: Record<string, unknown>) => Object.assign(localData, values),
            remove: async (key: string) => {
              delete localData[key];
            },
          },
          session: {
            get: async (key: string) => ({ [key]: sessionData[key] }),
            set: async (values: Record<string, unknown>) => Object.assign(sessionData, values),
            remove: async (key: string) => {
              delete sessionData[key];
            },
          },
        },
        tabs: {
          query: async () => [{ id: 1 }],
          onRemoved: noopEvent,
        },
        action: {
          onClicked: noopEvent,
          setBadgeText: async () => undefined,
          setBadgeBackgroundColor: async () => undefined,
        },
        sidePanel: { setPanelBehavior: async () => undefined },
        commands: { onCommand: noopEvent },
      };
    },
    { initialShare, sessionId, longSlug, longPin },
  );

  await page.route('**/api/auth/extension/account', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ name: 'Synthetic account', email: 'synthetic@example.test', plan: 'test' }),
    }),
  );
}

test('narrow share layout is readable, non-overflowing and copy is exact', async ({ page }) => {
  await mockExtension(page, 'active');

  for (const width of [280, 320, 360, 600]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await page.getByRole('tab', { name: 'Chia sẻ' }).click();

    const url = `http://127.0.0.1:4174/m/${longSlug}`;
    await expect(page.getByLabel('Đường dẫn chia sẻ')).toHaveValue(url);
    await expect(page.getByText(longPin, { exact: false })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Mã QR mở cuộc họp trực tuyến' })).toBeVisible();

    const layout = await page.evaluate(() => {
      const qr = document.querySelector('#shareQr')!.getBoundingClientRect();
      const urlInput = document.querySelector('#shareUrl')!.getBoundingClientRect();
      const pin = document.querySelector('#sharePin')!.getBoundingClientRect();
      const textarea = document.querySelector('#shareUrl') as HTMLTextAreaElement;
      return {
        documentFits: document.documentElement.scrollWidth <= window.innerWidth,
        qrFits: qr.left >= 0 && qr.right <= window.innerWidth,
        urlFits: urlInput.left >= 0 && urlInput.right <= window.innerWidth,
        pinFits: pin.left >= 0 && pin.right <= window.innerWidth,
        order: qr.top < urlInput.top && urlInput.top < pin.top,
        urlNoHorizontalScroll: textarea.scrollWidth <= textarea.clientWidth,
      };
    });
    expect(layout).toEqual({
      documentFits: true,
      qrFits: true,
      urlFits: true,
      pinFits: true,
      order: true,
      urlNoHorizontalScroll: true,
    });

    await page.getByRole('button', { name: 'Sao chép đường dẫn' }).click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __shareTest: { copied: string } }).__shareTest.copied))
      .toBe(url);
  }
});

test('share lifecycle, duplicate actions, reopening and missing responses are guarded', async ({ page }) => {
  await mockExtension(page, null);
  await page.goto('/');
  await page.getByRole('tab', { name: 'Chia sẻ' }).click();

  const shareButton = page.getByRole('button', { name: 'Chia sẻ cuộc họp' });
  await shareButton.evaluate((button) => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await expect(page.getByRole('button', { name: 'Dừng chia sẻ' })).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { __shareTest: { shareCalls: number } }).__shareTest.shareCalls),
  ).toBe(1);
  await expect(page.getByLabel('Đường dẫn chia sẻ')).toHaveValue(`http://127.0.0.1:4174/m/${longSlug}`);

  const pauseButton = page.getByRole('button', { name: 'Dừng chia sẻ' });
  await pauseButton.evaluate((button) => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await expect(page.getByRole('button', { name: 'Tiếp tục chia sẻ' })).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { __shareTest: { pauseCalls: number } }).__shareTest.pauseCalls),
  ).toBe(1);
  expect(
    await page.evaluate(() => (window as unknown as { __shareTest: { stopCalls: number } }).__shareTest.stopCalls),
  ).toBe(0);

  await page.getByRole('button', { name: 'Tiếp tục chia sẻ' }).click();
  await expect(page.getByRole('button', { name: 'Dừng chia sẻ' })).toBeVisible();

  await page.reload();
  await page.getByRole('tab', { name: 'Chia sẻ' }).click();
  await expect(page.getByRole('button', { name: 'Dừng chia sẻ' })).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { __shareTest: { shareCalls: number } }).__shareTest.shareCalls),
  ).toBe(1);

  await page.evaluate(() => {
    const test = (
      window as unknown as {
        __shareTest: { shareBehavior: string; shareCalls: number; share: unknown };
      }
    ).__shareTest;
    test.shareBehavior = 'pending';
    test.share = null;
    (window as unknown as { __persistShareTest: () => void }).__persistShareTest();
  });
  await page.reload();
  await page.getByRole('tab', { name: 'Chia sẻ' }).click();
  await page.getByRole('button', { name: 'Chia sẻ cuộc họp' }).click();
  await expect(page.getByText('Đang tạo chia sẻ…', { exact: true })).toBeVisible();
  await expect(page.locator('#shareOutput')).toBeHidden();
  await expect(page.getByLabel('Đường dẫn chia sẻ')).toHaveValue('');

  await page.evaluate(() => {
    (window as unknown as { __emitShareMessage: (message: unknown) => void }).__emitShareMessage({
      type: 'PUBLISH_STATE',
      sessionId: 'synthetic-local-session',
      connected: false,
      status: 'active',
      message: 'Kết nối chia sẻ đã đóng.',
    });
  });
  await expect(page.getByText('Kết nối chia sẻ đã đóng.', { exact: true })).toBeVisible();

  await page.evaluate(() => {
    (window as unknown as { __emitShareMessage: (message: unknown) => void }).__emitShareMessage({
      type: 'CAPTURE_STATE',
      state: { status: 'reconnecting', sessionId: 'synthetic-local-session', message: 'Đang kết nối lại.' },
    });
  });
  await expect(page.locator('#statusText')).toContainText('Đang kết nối lại…');
});

test('keyboard, visible focus, status and axe checks pass on the share panel', async ({ page }) => {
  await mockExtension(page, 'paused');
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto('/');

  await page.getByRole('tab', { name: 'Chia sẻ' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Chia sẻ' })).toHaveAttribute('aria-selected', 'true');

  const resume = page.getByRole('button', { name: 'Tiếp tục chia sẻ' });
  await resume.focus();
  await page.keyboard.press('Tab');
  await resume.focus();
  const focus = await resume.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
      visible: element.matches(':focus-visible'),
    };
  });
  expect(focus.outlineWidth).not.toBe('0px');
  expect(focus.visible).toBe(true);
  await expect(page.locator('#shareResult')).toContainText('Chia sẻ đang tạm dừng.');

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
});
