'use client';

import { useState } from 'react';
import styles from './page.module.css';

export function ExtensionToken() {
  const [token, setToken] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function createToken() {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/auth/extension-token', { method: 'POST' });
      const data = (await response.json()) as { token?: string; error?: string; expiresAt?: string };
      if (!response.ok || !data.token)
        throw new Error(
          data.error === 'forbidden' ? 'Gói hiện tại chưa bật phát cuộc họp lên web.' : 'Không thể tạo token.',
        );
      setToken(data.token);
      setMessage(
        `Token hết hạn lúc ${new Date(data.expiresAt!).toLocaleTimeString()}. Hãy sao chép vào phần Cài đặt của extension.`,
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Không thể tạo token.');
    } finally {
      setBusy(false);
    }
  }

  async function copyToken() {
    await navigator.clipboard.writeText(token);
    setMessage('Đã sao chép token. Hãy dán vào Cài đặt của extension.');
  }

  return (
    <section aria-labelledby="extension-sync-title">
      <h2 id="extension-sync-title">Đồng bộ extension</h2>
      <p>Tạo token tạm thời để phát cuộc họp lên web. Token chỉ hiển thị trên trang này và hết hạn sau một giờ.</p>
      <button type="button" onClick={() => void createToken()} disabled={busy}>
        {busy ? 'Đang tạo…' : 'Tạo token đồng bộ'}
      </button>
      {token ? (
        <div>
          <label htmlFor="extension-token">Token (chỉ dùng trong một giờ)</label>
          <input id="extension-token" readOnly value={token} autoComplete="off" />
          <button type="button" onClick={() => void copyToken()}>
            Sao chép token
          </button>
        </div>
      ) : null}
      <p role="status" aria-live="polite">
        {message}
      </p>
      <p className={styles.comingSoon}>
        Không lưu token này vào tin nhắn hoặc nơi công khai. Nếu hết hạn, hãy tạo token mới.
      </p>
    </section>
  );
}
