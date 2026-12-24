'use client';

import { Badge, Button, Input, Label } from '@lst/ui';
import {
  AudioLines,
  CalendarCheck,
  CircleAlert,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useViewerPin } from '../_hooks/use-viewer-pin';
import type { SharedContent, ViewerAccess } from '../_lib/viewer-types';

function ViewerBrand() {
  return (
    <>
      <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
        <AudioLines aria-hidden="true" />
      </span>
      <span className="text-sm font-semibold">Live Subtitles</span>
    </>
  );
}

/** Displays pre-access checking, ended, and retryable error states without meeting metadata. */
export function ViewerAccessStatus({
  access,
  onRetry,
}: {
  access: Exclude<ViewerAccess, 'available'>;
  onRetry: () => void;
}) {
  const StatusIcon = access === 'checking' ? LoaderCircle : access === 'ended' ? CalendarCheck : CircleAlert;
  return (
    <main className="flex min-h-screen flex-col bg-background">
      <header className="mx-auto w-full max-w-6xl px-5 py-6 sm:px-8">
        <Link
          href="/"
          className="inline-flex items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
        >
          <ViewerBrand />
        </Link>
      </header>

      <section className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-10 px-5 pb-16 sm:px-8 lg:grid-cols-2 lg:gap-16">
        <div className="max-w-xl py-4">
          <Badge variant="secondary">Liên kết xem cuộc họp</Badge>
          <div role={access === 'checking' ? 'status' : undefined}>
            <h1 className="mt-5 text-3xl font-semibold leading-tight sm:text-4xl">
              {access === 'checking'
                ? 'Đang kiểm tra cuộc họp…'
                : access === 'ended'
                  ? 'Cuộc họp đã kết thúc'
                  : 'Không thể kiểm tra cuộc họp'}
            </h1>
            <p
              role={access === 'error' ? 'alert' : undefined}
              className="mt-4 max-w-md text-base leading-relaxed text-muted-foreground"
            >
              {access === 'checking'
                ? 'Vui lòng đợi trong giây lát. Chúng tôi đang kiểm tra liên kết của bạn.'
                : access === 'ended'
                  ? 'Phiên chia sẻ trực tiếp đã khép lại, nên nội dung không còn khả dụng qua liên kết này.'
                  : 'Không thể kiểm tra liên kết lúc này. Hãy thử lại sau ít phút.'}
            </p>
          </div>
          {access === 'ended' ? (
            <>
              <Button asChild size="lg" className="mt-7">
                <Link href="/">Về trang chủ</Link>
              </Button>
              <p className="mt-8 max-w-md border-t pt-5 text-sm leading-relaxed text-muted-foreground">
                Cần trợ giúp? Hãy liên hệ người tổ chức cuộc họp.
              </p>
            </>
          ) : access === 'error' ? (
            <Button size="lg" className="mt-7" onClick={onRetry}>
              <RefreshCw data-icon="inline-start" /> Thử lại
            </Button>
          ) : null}
        </div>

        <div
          aria-hidden="true"
          className="relative flex min-h-64 items-center justify-center overflow-hidden rounded-3xl bg-secondary p-8 sm:min-h-80 sm:p-12"
        >
          <svg viewBox="0 0 360 240" fill="none" className="w-full max-w-sm">
            <rect x="22" y="24" width="298" height="186" rx="20" fill="var(--card)" />
            <path d="M22 76h298" stroke="var(--border)" strokeWidth="2" />
            <circle cx="51" cy="50" r="13" fill="var(--secondary)" />
            <path d="M46 50h10m-5-5v10" stroke="var(--primary)" strokeWidth="2" strokeLinecap="round" />
            <path d="M78 45h86m-86 10h52" stroke="var(--border)" strokeWidth="6" strokeLinecap="round" />
            <circle cx="57" cy="110" r="12" fill="var(--secondary)" />
            <path
              d="M81 105h161m-161 15h117"
              stroke="var(--foreground)"
              strokeOpacity=".2"
              strokeWidth="7"
              strokeLinecap="round"
            />
            <path
              d="M81 142h139m-139 15h90"
              stroke="var(--primary)"
              strokeOpacity=".45"
              strokeWidth="7"
              strokeLinecap="round"
            />
            <path d="M49 182h161" stroke="var(--border)" strokeWidth="5" strokeLinecap="round" />
          </svg>
          <span className="absolute bottom-8 right-8 flex size-16 items-center justify-center rounded-2xl border-4 border-secondary bg-primary text-primary-foreground sm:bottom-12 sm:right-12">
            <StatusIcon className={access === 'checking' ? 'motion-safe:animate-spin' : undefined} />
          </span>
        </div>
      </section>
    </main>
  );
}

/** Collects the PIN and reports either authorized content or a meeting that ended during entry. */
export function ViewerPinEntry({
  slug,
  onOpen,
  onEnded,
}: {
  slug: string;
  onOpen: (content: SharedContent) => void;
  onEnded: () => void;
}) {
  const { pin, setPin, error, busy, submit } = useViewerPin(slug, onOpen, onEnded);

  return (
    <main className="flex min-h-screen flex-col bg-background">
      <header className="mx-auto flex w-full max-w-6xl items-center gap-3 px-5 py-6 sm:px-8">
        <ViewerBrand />
      </header>
      <div className="flex flex-1 items-center justify-center px-5 pb-20">
        <section className="w-full max-w-md rounded-3xl border bg-card p-7 shadow-sm sm:p-10">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-secondary text-secondary-foreground">
            <LockKeyhole aria-hidden="true" />
          </span>
          <p className="mt-6 text-xs font-semibold tracking-widest text-muted-foreground uppercase">
            Cuộc họp được chia sẻ
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Cùng theo dõi cuộc trò chuyện</h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            Nhập mã truy cập do người tổ chức cung cấp để xem phụ đề và bản dịch.
          </p>
          <form
            className="mt-8 flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <Label htmlFor="share-pin">Mã truy cập riêng</Label>
            <Input
              id="share-pin"
              value={pin}
              onChange={(event) => setPin(event.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6,12}"
              required
              minLength={6}
              maxLength={12}
              aria-describedby={error ? 'pin-error' : undefined}
              aria-invalid={Boolean(error)}
            />
            <Button type="submit" disabled={busy}>
              {busy ? 'Đang kiểm tra…' : 'Mở cuộc họp'}
            </Button>
            <p id="pin-error" role="status" aria-live="polite" className="text-sm text-destructive">
              {error}
            </p>
          </form>
          <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
            <ShieldCheck aria-hidden="true" className="size-4" /> Chỉ người có mã mới có thể truy cập.
          </p>
        </section>
      </div>
    </main>
  );
}
