import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ load: vi.fn(), fetch: vi.fn() }));
vi.mock('../src/lib/extension-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/extension-auth')>()),
  loadExtensionAuth: mocks.load,
  fetchExtensionAccount: mocks.fetch,
}));

import { ExtensionAuthError } from '../src/lib/extension-auth';
import { initAccountPanel } from '../src/sidepanel/account';

function button() {
  const listeners = new Map<string, () => void>();
  return {
    hidden: true,
    addEventListener: (name: string, handler: () => void) => listeners.set(name, handler),
    click: () => listeners.get('click')?.(),
  };
}

function elements() {
  return {
    accountInfo: { textContent: '' } as HTMLElement,
    accountLogin: button() as unknown as HTMLButtonElement,
    accountRetry: button() as unknown as HTMLButtonElement,
  };
}

const session = { accessToken: 't'.repeat(43), expiresAt: '2099-01-01T00:00:00.000Z' };

describe('side panel account', () => {
  const openOptionsPage = vi.fn();

  beforeEach(() => {
    mocks.load.mockReset();
    mocks.fetch.mockReset();
    openOptionsPage.mockReset();
    vi.stubGlobal('chrome', { runtime: { openOptionsPage } });
    vi.stubGlobal('window', { setTimeout: vi.fn(() => 1), clearTimeout: vi.fn() });
  });

  it('offers login in settings while signed out', async () => {
    mocks.load.mockResolvedValue(null);
    const els = elements();
    initAccountPanel(els);
    await vi.waitFor(() => expect(els.accountLogin.hidden).toBe(false));
    expect(els.accountInfo.textContent).toBe('Chưa đăng nhập.');
    els.accountLogin.click();
    expect(openOptionsPage).toHaveBeenCalledOnce();
  });

  it('shows user and plan and updates when signing out', async () => {
    mocks.load.mockResolvedValue(session);
    mocks.fetch.mockResolvedValue({ name: 'Synthetic User', email: 'account@example.test', plan: 'Free' });
    const els = elements();
    const panel = initAccountPanel(els);
    await vi.waitFor(() => expect(els.accountInfo.textContent).toContain('Synthetic User'));
    expect(els.accountInfo.textContent).toContain('Free');
    expect(els.accountLogin.hidden).toBe(true);
    expect(window.setTimeout).toHaveBeenCalledWith(expect.any(Function), 2_147_483_647);
    mocks.load.mockResolvedValue(null);
    await panel.refresh();
    expect(els.accountInfo.textContent).toBe('Chưa đăng nhập.');
    expect(panel.getAuth()).toBeNull();
  });

  it('shows retry for network errors and login for revoked sessions', async () => {
    mocks.load.mockResolvedValue(session);
    mocks.fetch.mockRejectedValueOnce(new Error('offline'));
    const els = elements();
    const panel = initAccountPanel(els);
    await vi.waitFor(() => expect(els.accountRetry.hidden).toBe(false));
    expect(els.accountLogin.hidden).toBe(true);
    mocks.fetch.mockRejectedValueOnce(new ExtensionAuthError('expired', 'expired'));
    await panel.refresh();
    expect(els.accountLogin.hidden).toBe(false);
    expect(els.accountInfo.textContent).toContain('hết hạn');
    expect(panel.getAuth()).toBeNull();
  });

  it('does not display an old account when sign-out wins a pending request', async () => {
    let resolveAccount!: (value: { name: string; email: string; plan: string }) => void;
    mocks.load.mockResolvedValueOnce(session).mockResolvedValue(null);
    mocks.fetch.mockReturnValue(new Promise((resolve) => (resolveAccount = resolve)));
    const els = elements();
    const panel = initAccountPanel(els);
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
    await panel.refresh();
    resolveAccount({ name: 'Old User', email: 'account@example.test', plan: 'Free' });
    await Promise.resolve();
    expect(els.accountInfo.textContent).toBe('Chưa đăng nhập.');
  });
});
