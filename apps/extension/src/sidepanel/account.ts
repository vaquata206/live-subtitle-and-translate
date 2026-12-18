import {
  ExtensionAuthError,
  extensionAuthStatus,
  fetchExtensionAccount,
  loadExtensionAuth,
  type ExtensionAuthSession,
} from '../lib/extension-auth';

export function initAccountPanel(els: {
  accountInfo: HTMLElement;
  accountLogin: HTMLButtonElement;
  accountRetry: HTMLButtonElement;
}) {
  let shareAuth: ExtensionAuthSession | null = null;
  let revision = 0;
  let expiryTimer: number | undefined;

  function setAccountInfo(text: string) {
    els.accountInfo.textContent = text;
    els.accountInfo.title = text;
  }

  async function refresh() {
    const current = ++revision;
    window.clearTimeout(expiryTimer);
    setAccountInfo('Đang kiểm tra tài khoản…');
    els.accountLogin.hidden = true;
    els.accountRetry.hidden = true;
    shareAuth = null;
    try {
      const auth = await loadExtensionAuth();
      if (current !== revision) return;
      shareAuth = auth;
      const status = extensionAuthStatus(auth);
      if (status !== 'signed_in' || !auth) {
        setAccountInfo(status === 'expired' ? 'Phiên đăng nhập đã hết hạn.' : 'Chưa đăng nhập.');
        els.accountLogin.hidden = false;
        return;
      }
      expiryTimer = window.setTimeout(
        () => void refresh(),
        Math.min(Date.parse(auth.expiresAt) - Date.now() + 50, 2_147_483_647),
      );
      const account = await fetchExtensionAccount(auth);
      if (current !== revision) return;
      setAccountInfo(`${account.name ?? 'Tài khoản'} (${account.email}) · Gói: ${account.plan}`);
    } catch (error) {
      if (current !== revision) return;
      if (error instanceof ExtensionAuthError && error.code === 'expired') {
        shareAuth = null;
        setAccountInfo('Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.');
        els.accountLogin.hidden = false;
      } else {
        setAccountInfo('Không tải được thông tin tài khoản.');
        els.accountRetry.hidden = false;
      }
    }
  }

  els.accountLogin.addEventListener('click', () => chrome.runtime.openOptionsPage());
  els.accountRetry.addEventListener('click', () => void refresh());
  void refresh();
  return { refresh, getAuth: () => shareAuth };
}
