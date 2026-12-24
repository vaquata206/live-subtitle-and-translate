# Live Subtitles & Translate

Phụ đề trực tiếp, dịch song ngữ và biên bản cuộc họp cho Google Meet, Microsoft Teams, Zoom web và mọi tab có âm thanh. Gồm:

- **Chrome extension** ([apps/extension](apps/extension/README.md)): bắt âm thanh tab, phụ đề, dịch, tóm tắt, xuất biên bản DOCX. Các tính năng chạy cục bộ không cần tài khoản; chỉ cần đăng nhập khi chia sẻ cuộc họp lên web.
- **Phân hệ web**: landing page, dashboard, quản lý cuộc họp, nhận dữ liệu realtime và viewer công khai bằng PIN. Luồng đăng nhập/chia sẻ trực tiếp từ extension đang được cập nhật theo [đặc tả V1](docs/v1/spec.md).

## Cấu trúc

| Thư mục                 | Nội dung                                                                      |
| ----------------------- | ----------------------------------------------------------------------------- |
| `apps/extension`        | Chrome extension (Vite) → file zip cho Chrome Web Store                       |
| `apps/web`              | Next.js 16: landing, dashboard `/app`, người xem `/m/[slug]`, admin, REST     |
| `apps/realtime`         | Fastify + WebSocket: nhận dữ liệu từ extension, phát SSE cho người xem        |
| `apps/worker`           | BullMQ: dịch cho người xem, AI managed, email, dọn dữ liệu                    |
| `packages/core`         | Logic dùng chung: kiểu dữ liệu, transcript, tạo biên bản, DOCX, dịch, tóm tắt |
| `packages/protocol`     | Schema zod có phiên bản cho giao thức realtime/REST                           |
| `packages/entitlements` | Danh mục tính năng, gói cước, hàm kiểm tra quyền                              |
| `packages/db`           | Chỉ dùng phía server: schema Drizzle, migration                               |
| `packages/ui`           | Design system: token Tailwind v4, component kiểu shadcn/ui, Storybook         |
| `packages/config`       | tsconfig / ESLint / Prettier dùng chung                                       |
| `infra/`                | Docker Compose cho môi trường dev, Dockerfile                                 |

Quy tắc phụ thuộc, lệnh và quy ước cho người và AI agent: xem [AGENTS.md](AGENTS.md). Công cụ cho agent (skills, instructions, agents, MCP): [.github/AGENT_TOOLING.md](.github/AGENT_TOOLING.md).

## Bắt đầu

Yêu cầu: Node.js 22+ (khuyến nghị 24), Docker Desktop (cho Postgres/Redis), Chrome 116+.

```powershell
# pnpm qua corepack (không cần cài toàn cục). Nếu `corepack enable` báo EPERM,
# cài shim vào thư mục người dùng và thêm vào PATH:
New-Item -ItemType Directory -Force "$env:USERPROFILE\.corepack-shims" | Out-Null
corepack enable pnpm --install-directory "$env:USERPROFILE\.corepack-shims"
$env:PATH = "$env:USERPROFILE\.corepack-shims;$env:PATH"

pnpm install
Copy-Item .env.example .env.local  # sửa giá trị nếu cần
Copy-Item .env.test.example .env.test.local # chỉ cần cho integration/E2E test
pnpm infra:up                      # Postgres, Redis, Mailpit (http://localhost:8025), MinIO
pnpm --filter @lst/db db:migrate   # tạo bảng + đồng bộ danh mục tính năng + gói Free
pnpm dev                           # chạy song song web (:3000), realtime (:4000), worker, extension (watch)
```

### Cấu hình môi trường

Quản lý cấu hình phát triển trong `.env.local` ở gốc (không commit); cấu hình test nằm riêng trong `.env.test.local`. Giá trị đã đặt trong môi trường terminal luôn được ưu tiên. Khởi động lại service sau khi sửa file. Các lệnh `start` khi triển khai không nạp file local: hệ thống triển khai phải cấp biến môi trường trực tiếp.

| Thành phần                   | File local / cách nạp                     | Biến chính                                                                                                                     |
| ---------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Web (`dev`, `build`)         | `.env.local` gốc qua loader               | `DATABASE_URL`, các biến web được liệt kê bên dưới, `REDIS_URL`, `SMTP_URL`, `LOG_LEVEL`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| Realtime (`dev`)             | `.env.local` gốc qua loader               | `DATABASE_URL`, `AUTH_ROLE_ID_READ_ENABLED`, `HOST`, `REALTIME_PORT` (ánh xạ thành `PORT`), `LOG_LEVEL`                        |
| Worker (`dev`)               | `.env.local` gốc qua loader               | `REDIS_URL`                                                                                                                    |
| Migration (`db:migrate`)     | `.env.local` gốc qua loader               | `DATABASE_URL_UNPOOLED`; dùng `DATABASE_URL` nếu chưa đặt URL direct                                                           |
| Drizzle Studio (`db:studio`) | `.env.local` gốc qua loader               | `DATABASE_URL`                                                                                                                 |
| Extension (`dev`, `build`)   | Vite đọc `.env.local` gốc                 | `VITE_WEB_APP_URL` (public, nhúng lúc build)                                                                                   |
| Integration / app E2E Neon   | `.env.test.local` gốc qua script `:neon`  | `DB_TEST_PROVIDER`, `NEON_TEST_DATABASE_URL`, `NEON_TEST_BRANCH_ID`, `NEON_PRODUCTION_BRANCH_ID`                               |
| Integration / app E2E local  | `.env.test.local` gốc qua script `:local` | `DB_TEST_ADMIN_URL`, tùy chọn `DB_TEST_PROVIDER=local`                                                                         |

Web và realtime dùng chung `DATABASE_URL` pooled; `DATABASE_URL_UNPOOLED` phải trỏ đúng cùng database qua direct endpoint. Nếu terminal đã chọn `DATABASE_URL` khác, loader không tự ghép URL direct từ file; đặt cả hai biến trong terminal nếu cần URL direct. Biến `PORT` được truyền trực tiếp khi triển khai; không dùng `PORT` trong file root cho realtime để tránh ảnh hưởng Next.js.

Migration chạy trong integration/E2E chỉ áp dụng cho database test. Trước khi dùng viewer, cần áp dụng migration hiện tại cho database ứng dụng bằng `corepack pnpm --filter @lst/db db:migrate` sau khi xác nhận đúng database và kế hoạch sao lưu.

Các biến web được nạp là `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_GOOGLE_EXTENSION_ID`, `AUTH_ROLE_ID_READ_ENABLED`, `APP_DASHBOARD_V1_ENABLED`, `APP_MEETINGS_V1_ENABLED`, `NEXT_PUBLIC_APP_URL` và `NEXT_PUBLIC_REALTIME_URL`.

`NEXT_PUBLIC_*` và `VITE_*` không phải secret. Phải build lại web hoặc extension tương ứng sau khi đổi biến public. Turbo tính cache build theo file runtime và các biến public truyền từ terminal. Cờ `AUTH_ROLE_ID_READ_ENABLED` dùng chung cho web/realtime; chỉ bật sau khi hoàn tất [các điều kiện rollout](docs/v1/decisions.md#rollout-usersrole_id).

| Lệnh                                   | Mô tả                                       |
| -------------------------------------- | ------------------------------------------- |
| `pnpm turbo run lint typecheck test`   | Kiểm tra toàn bộ                            |
| `pnpm build`                           | Build mọi app                               |
| `pnpm --filter @lst/<tên> <script>`    | Chạy script của một workspace               |
| `pnpm --filter @lst/ui storybook`      | Xem design system tại http://localhost:6006 |
| `pnpm --filter @lst/extension package` | Đóng gói extension cho Chrome Web Store     |
| `pnpm --filter @lst/db db:generate`    | Sinh migration sau khi sửa schema           |

## Trang giới thiệu công khai

Trang `/` trong `apps/web` giới thiệu các tính năng tiện ích hiện có, bản xem trước song ngữ tĩnh, quy trình sử dụng và hướng dẫn cài từ mã nguồn. Nội dung tập trung tại `apps/web/src/lib/marketing.ts`; các gói minh họa được truyền qua props, chưa kết nối thanh toán, tài khoản hay cơ sở dữ liệu.

Giao diện dùng minh họa vector cuộc họp tự thiết kế, bảng màu xanh–tím và các khối tính năng có điểm nhấn. Sóng âm minh họa và hiệu ứng mở trang chỉ chạy một lượt ngắn dưới 5 giây, không thu âm hay phát dữ liệu thật; hiệu ứng tự tắt khi bật chế độ giảm chuyển động của hệ điều hành.

Chạy riêng trang web bằng `corepack pnpm --filter @lst/web dev`. Không cần Postgres hoặc Redis cho trang giới thiệu. Dữ liệu mô phỏng không thu âm hay gọi dịch vụ AI; dùng tiện ích thật với dịch vụ AI qua API cần mạng và khóa riêng. Trang marketing không thực hiện chia sẻ cuộc họp; luồng tích hợp extension theo đăng nhập Google và nút chia sẻ tường minh được theo dõi trong [lộ trình V1](docs/v1/tasks.md).

Máy chủ web phát triển dùng Webpack để tránh vòng lặp tải lại HMR của Turbopack. Khởi động lại máy chủ web đang chạy để áp dụng thay đổi; cấu hình này không thay đổi bản build production.

Khi triển khai, đặt `NEXT_PUBLIC_APP_URL` thành URL công khai của trang web trong môi trường **trước khi build** để liên kết ảnh Open Graph dùng đúng tên miền. Môi trường phát triển mặc định dùng `http://localhost:3000`.

Kiểm thử giao diện: chạy `corepack pnpm --filter @lst/web test:e2e:install` một lần, rồi `corepack pnpm --filter @lst/web test:e2e`. Playwright tự chạy web dev nếu chưa có server; CI kiểm thử bản production sau build. Bộ kiểm thử bao gồm điều hướng bàn phím, gói demo, responsive và axe WCAG 2.2 AA ở chế độ sáng/tối. Nếu chính sách Windows chặn Chromium, cần môi trường kiểm thử được cho phép; không vô hiệu hóa chính sách bảo vệ.

Kiểm thử dashboard đã đăng nhập:

- Docker/local: đặt `DB_TEST_PROVIDER=local` và `DB_TEST_ADMIN_URL` trong `.env.test.local`, trỏ tới PostgreSQL trên loopback có tên database bắt đầu bằng `test`, rồi chạy `corepack pnpm --filter @lst/web test:e2e:app:local`. Bộ kiểm thử tạo database tạm, seed người dùng giả và tự dọn database sau khi hoàn tất.
- Neon: cấu hình `.env.test.local` như bên dưới, rồi chạy `corepack pnpm --filter @lst/web test:e2e:app:neon`. Harness reset schema `public` và `drizzle` trong database test; nhánh test chỉ dùng fixture synthetic.

Không đưa `NEON_API_KEY` hoặc URL có credential vào source code, issue, log hoặc client bundle.

Kiểm thử PostgreSQL integration cho web và realtime:

- Với Neon, đặt bốn biến `DB_TEST_PROVIDER=neon`, `NEON_TEST_DATABASE_URL`, `NEON_TEST_BRANCH_ID` và `NEON_PRODUCTION_BRANCH_ID` trong `.env.test.local` ở gốc. URL phải dùng direct endpoint của database test riêng; biến đã có trong terminal được ưu tiên hơn file.
- Xác minh URL thực sự thuộc branch test, khác production và database dev. Guard hiện chỉ so sánh branch ID được khai báo, không xác minh URL thuộc branch đó.
- Chạy lần lượt `corepack pnpm --filter @lst/web test:integration:neon` và `corepack pnpm --filter @lst/realtime test:integration:neon`. Mỗi lần test xóa và tạo lại schema `public` và `drizzle`. Harness dùng advisory lock để từ chối các lượt chạy harness đồng thời trên cùng database; lock không ngăn công cụ khác ghi hoặc xóa dữ liệu.
- Với PostgreSQL local, cấu hình `.env.test.local` rồi dùng script `test:integration:local` tương ứng. Nếu đã truyền biến môi trường trực tiếp, có thể dùng script `test:integration`. Hai script `:local` và `:neon` từ chối chạy nếu provider không khớp. Unit test `test` không cần database thật.

Danh sách `/app/meetings` lọc cuộc họp đang diễn ra hoặc đã kết thúc và phân trang phía server; phạm vi dữ liệu vẫn theo quyền metadata của tài khoản.
Nội dung cuộc họp đã kết thúc trong trang riêng của chủ cuộc họp chỉ đọc được trong `history.retention_days`; cuộc họp live vẫn đọc được với mức `0`. Viewer công khai chỉ truy cập khi cuộc họp đang live. Chi tiết xem [quyết định retention](docs/v1/decisions.md#thời-hạn-xem-nội-dung-cuộc-họp--đã-chốt-trong-pr-8).
Để tắt giao diện và điều hướng cuộc họp, đặt `APP_MEETINGS_V1_ENABLED=false`; dữ liệu và API hiện có không bị xóa.

## Lộ trình

1. **Nền tảng** (đã xong): monorepo, tách package dùng chung, khung các app, design system, Docker dev, CI, công cụ cho agent.
2. **Tích hợp chia sẻ live từ extension**: cấu hình URL web khi build, đăng nhập Google trong extension, chỉ publish sau khi bấm **Chia sẻ cuộc họp**, kiểm tra quyền phía server và cấp link + PIN cho viewer chỉ truy cập khi cuộc họp đang live.
3. Trải nghiệm người xem và lịch sử: dịch theo ngôn ngữ người xem, biên bản trên web, tìm kiếm.
4. AI hybrid và hạn mức: token Deepgram tạm thời, LLM do server quản lý.
5. Hoàn thiện, bảo mật, phát hành.
