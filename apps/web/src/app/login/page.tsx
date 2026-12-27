import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AudioLines, ArrowLeft, LockKeyhole } from 'lucide-react';
import { GoogleMark } from '@lst/ui/components/google-mark';
import { getCurrentUser } from '@/lib/auth/server';
import styles from './login.module.css';

export const metadata: Metadata = {
  title: 'Đăng nhập',
  description: 'Đăng nhập Live Subtitles bằng tài khoản Google.',
  robots: { index: false, follow: false },
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ google?: string }> }) {
  const [user, params] = await Promise.all([getCurrentUser(), searchParams]);
  if (user) redirect('/app');

  return (
    <main className={styles.page}>
      <h1 className="sr-only">Đăng nhập Live Subtitles</h1>
      <Link href="/" className={styles.backLink}>
        <ArrowLeft aria-hidden="true" size={17} />
        Về trang chủ
      </Link>

      <section className={styles.shell} aria-label="Đăng nhập Live Subtitles">
        <aside className={styles.story} aria-label="Phụ đề song ngữ trực tiếp">
          <Link className={styles.brand} href="/" aria-label="Live Subtitles, về trang chủ">
            <span className={styles.brandIcon}>
              <AudioLines aria-hidden="true" size={21} />
            </span>
            <span>Live Subtitles</span>
          </Link>

          <div className={styles.storyContent}>
            <div className={styles.waveform} aria-hidden="true">
              {Array.from({ length: 31 }, (_, index) => (
                <span key={index} style={{ '--bar': `${18 + ((index * 19 + 13) % 58)}%` } as React.CSSProperties} />
              ))}
            </div>
            <p className={styles.storyEyebrow}>Nghe rõ hơn. Kết nối nhiều hơn.</p>
            <h2>Cuộc trò chuyện không còn rào cản ngôn ngữ.</h2>
            <div className={styles.caption}>
              <p lang="en">Let’s make sure everyone is on the same page.</p>
              <p lang="vi">Hãy cùng đảm bảo mọi người đều hiểu như nhau.</p>
            </div>
          </div>

          <p className={styles.storyFootnote}>Phụ đề trực tiếp · Dịch song ngữ · Biên bản cuộc họp</p>
        </aside>

        <div className={styles.formPanel}>
          <div className={styles.formContent}>
            <p className={styles.mobileBrand}>
              <AudioLines aria-hidden="true" size={20} /> Live Subtitles
            </p>
            <p className={styles.kicker}>Chào mừng bạn</p>
            <h2>Đăng nhập</h2>
            <p className={styles.intro}>Đăng nhập để tiếp tục đến không gian làm việc của bạn.</p>

            {params.google ? (
              <p className={styles.authMessage} role="status">
                {params.google === 'not_configured'
                  ? 'Đăng nhập Google chưa được cấu hình cho môi trường này.'
                  : 'Không thể đăng nhập bằng Google. Vui lòng thử lại.'}
              </p>
            ) : null}

            <Link className={styles.googleButton} href="/api/auth/google?returnTo=%2Fapp">
              <GoogleMark className={styles.googleMark} />
              <span>Tiếp tục với Google</span>
            </Link>

            <div className={styles.divider} aria-hidden="true">
              <span>hoặc</span>
            </div>

            <button type="button" className={styles.personalButton} disabled aria-describedby="personal-status">
              <LockKeyhole aria-hidden="true" size={17} />
              <span>Đăng nhập bằng tài khoản cá nhân</span>
              <span className={styles.comingSoon}>Sắp ra mắt</span>
            </button>
            <p id="personal-status" className={styles.accountNote}>
              Đăng nhập bằng email và mật khẩu sẽ sớm khả dụng.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
