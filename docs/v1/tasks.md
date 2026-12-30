# Lộ trình PR V1

> Tài liệu này được giữ làm tham khảo lịch sử, không còn là nơi theo dõi tiến độ task.
> Công việc tiếp theo được quản lý tại [GitHub Issues](https://github.com/vaquata206/live-subtitle-and-translate/issues).
> Trạng thái và thứ tự PR bên dưới có thể không còn cập nhật; xem issue để biết phạm vi và phụ thuộc hiện hành.

Mỗi mục dưới đây là **một PR độc lập**. Các PR không được bỏ test denied-path cho permission/entitlement. Mọi migration sinh bằng `corepack pnpm --filter @lst/db db:generate`; không sửa migration đã áp dụng bằng tay. Chiến lược ưu tiên additive/backfill; không drop cột `users.role` enum trong V1 rollout đầu.

Kế hoạch và task quản lý tài khoản người dùng được theo dõi riêng tại [user-account-management-tasks.md](./user-account-management-tasks.md).

## Theo dõi tính năng chia sẻ cuộc họp

Trạng thái dưới đây chỉ áp dụng cho phạm vi chia sẻ realtime, không khẳng định các PR khác đã được nghiệm thu.

| Công việc                                                   | Trạng thái                                   | Ghi chú                                                                                                                                                                                                               |
| ----------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rà soát hợp đồng hiện tại và ghi nhận quyết định PIN/replay | Hoàn tất                                     | Quyết định và runbook trong [decisions.md](./decisions.md); chưa triển khai DB thật.                                                                                                                                  |
| Đăng nhập extension, ingest và lịch sử owner (PR 5/9)       | Nền tảng đã có                               | Đã có OAuth/token phiên chung, ingest và API owner; replay/SSE còn thuộc PR 11.                                                                                                                                       |
| Thiết kế chuyển tiếp API/auth và kế hoạch rollout           | Đã duyệt thiết kế                            | Chưa có người dùng: thay đồng bộ HTTP/auth mới, giữ WS wire 1/2; không giữ publisher token cũ. Runbook/rollback trong decisions.                                                                                      |
| Chia sẻ và PIN phía server (PR 10)                          | Đã nghiệm thu nhánh test — sẵn sàng rollout  | Neon branch test, migration/PostgreSQL integration, web integration, Playwright/axe, unit/build và pg_dump/pg_restore đã pass; vẫn chờ áp migration và triển khai đồng bộ web/realtime/extension vào production.      |
| Tạm dừng/tiếp tục chia sẻ cùng meeting (PR 10a)             | Đã kiểm thử 10a.1–10a.4                      | Backend, lifecycle và kiểm thử PostgreSQL đã có; trải nghiệm end-to-end còn phụ thuộc 10b và PR 11.                                                                                                                   |
| Trạng thái và bố cục màn hình Chia sẻ extension (PR 10b)    | Đã nghiệm thu trình duyệt — sẵn sàng rollout | Khôi phục trạng thái share, ẩn nút tạo share khi đang share, thêm dừng/tiếp tục; QR → URL → PIN, hỗ trợ panel hẹp và sao chép URL; Playwright/axe synthetic panel checks đã pass.                                     |
| Replay và viewer SSE (PR 5/11, issue #12–13)                | Đang nghiệm thu                              | Issue #11 hoàn tất ranh giới snapshot/replay; issue #12 bổ sung reconnect bằng durable cursor và fallback snapshot; issue #13 phát hiện stop API trong polling realtime để đóng SSE với terminal status đúng một lần. |
| Chính sách vận hành trước rollout                           | Đã chốt chính sách PIN/backup                | PIN được bảo vệ như dữ liệu thông thường; backup tối đa 7 ngày theo decisions. Vẫn cần nghiệm thu vận hành và phục hồi theo protocol đang dùng.                                                                       |

Viewer hiển thị tên host, danh sách người nói và số kết nối viewer đang hoạt động trên một tiến trình realtime (mỗi tab là một kết nối; không phải số người dùng duy nhất), nhưng không hiển thị người đang nói. Tên quá giới hạn 80 ký tự của giao thức được rút gọn khi chia sẻ và extension thông báo cho người dùng. Phụ đề tạm chỉ hiển thị trong extension, không được truyền lên realtime. Tên người nói được đồng bộ cùng nội dung cuối hoặc khi đổi tên.

Tín hiệu người nói tạm thời được gộp và kiểm tra quyền riêng, không chặn hàng đợi lưu/phát phụ đề đã xác nhận; tín hiệu cũ bị loại khi có câu hoàn chỉnh hoặc kết thúc cuộc họp. Viewer tự theo nội dung mới khi đang ở cuối danh sách, giữ vị trí khi người xem cuộn lên và có nút quay về nội dung mới nhất. Văn bản tạm thời vẫn chỉ hiển thị trong extension, nên viewer không thể hiển thị sớm hơn kết quả xác nhận của nhận dạng giọng nói.

Timeline chèn lịch sử tạm dừng/tiếp tục theo mốc sequence đã lưu, hỗ trợ tìm văn bản, lọc người nói và chọn song ngữ/bản gốc/bản dịch; nếu chưa có bản dịch thì hiển thị bản gốc. Khi cuộc họp kết thúc qua publisher hoặc API dự phòng, viewer đang kết nối chỉ nhận thông báo kết thúc sau khi kiểm tra grant, chia sẻ và entitlement, rồi luồng đóng; không cấp thêm quyền đọc nội dung hay mở lại viewer sau khi kết thúc. Trạng thái kết thúc được phát khi lần kiểm tra tiếp theo hoàn tất nếu không có sự kiện publisher trực tiếp.

## PR 1a — Harness kiểm thử migration

**Mục tiêu:** thiết lập Vitest integration harness an toàn cho migration DB.

**Chấp nhận được khi:**

- Có `packages/db/tests` và script riêng `test:integration`.
- Harness tạo database tên ngẫu nhiên, chỉ chạy khi host là `localhost`/loopback và tên database có tiền tố `test`; luôn xóa database tạm trong nhánh `finally`, kể cả khi test lỗi.
- Fixture chỉ dùng dữ liệu giả.
- PR này kiểm tra áp toàn bộ migration hiện có lên database trống. Harness hỗ trợ dừng tại migration N-1 để PR 1b có thể chèn fixture giả rồi áp migration N.

**Quay lại:** bỏ harness và script riêng; không thay đổi schema hay database ngoài database test tạm.

## PR 1b — Role schema tương thích

**Phụ thuộc:** PR 1a; nguồn sự thật permission key đã chốt trong `decisions.md`.

**Mục tiêu:** bổ sung bảng role/permission và liên kết user-role mà chưa làm hỏng app cũ.

**Chấp nhận được khi:**

- Có role hệ thống `user/admin`, `is_system`, key ổn định unique; seed theo key lặp lại an toàn.
- Có bảng role/permission; permission key được seed từ nguồn catalog đã chốt và seed khớp ma trận role × quyền trong `permissions.md`.
- `users.role_id` nullable có FK `ON DELETE RESTRICT` và index; mọi user hiện tại được backfill đúng theo enum cũ, idempotent.
- Cột enum `users.role` và enum PostgreSQL cũ vẫn còn; dữ liệu hiện có không bị xóa/đổi tên.
- Runbook có SQL trong transaction, dùng dữ liệu giả làm ví dụ để operator gán admin đầu tiên; không thêm UI bootstrap.
- PR description/runbook nêu lệnh sao lưu trước migration (ví dụ `pg_dump --format=custom --file=<backup-file> <database>`), lệnh áp migration (`corepack pnpm --filter @lst/db db:migrate`) và kế hoạch quay lại. Quay lại bằng app đọc enum cũ; giữ schema/data mới, không chạy down migration xóa dữ liệu.

**Test bắt buộc:** upgrade test bắt đầu ở migration N-1, chèn fixture giả có cả `user` và `admin`, rồi áp migration N; kiểm tra seed/backfill chạy lặp an toàn, dữ liệu khớp và app cũ vẫn đọc enum. Harness từ PR 1a chỉ chạy trên database test tạm được bảo vệ bởi kiểm tra host/name.

`ON DELETE RESTRICT` chỉ ngăn xóa role đang được `users.role_id` tham chiếu; nó không ngăn xóa role hệ thống chưa có user. Kiểm soát role hệ thống và test denied-path thuộc PR 3.

**Dự kiến chạm:** `packages/db/src/schema.ts`, `packages/db/src/permissions.ts`, migration mới trong `packages/db/drizzle/`, `packages/db/tests/`, `docs/v1/role-runbook.md`.

**Quay lại:** operator cần sao lưu DB trước lệnh migration. Nếu rollback, chuyển app về đọc enum cũ, giữ bảng/cột mới và mapping; không chạy down migration drop cột/bảng. Việc xóa enum/cột legacy chỉ được xem xét trong task contract riêng có phê duyệt.

## PR 2 — Permission catalog và server resolver

**Mục tiêu:** khai báo permission key cố định, resolve role/scope phía server, đặt user mới vào role `user`.

**Chấp nhận được khi:**

- Unknown permission default deny; không nhận key tùy ý từ request/DB.
- Role admin không chỉnh permission; user permissions có thể cấu hình; custom role mặc định không có quyền.
- Built-in admin bypass entitlement chỉ qua effective entitlement server-side; mọi feature endpoint vẫn gọi `requireFeature`/`requireQuota`.
- Custom role/user không nhận bypass package chỉ vì có quyền quản trị.
- Chỉ được delegate permission mà actor đang có; `roles.manage` không cho cấu hình/cấp permission ngoài tập quyền delegate được.
- Đăng ký OAuth không nhận role từ client; luôn gán `user`.
- Resolver vẫn đọc `users.role` legacy; chưa bật đọc `role_id`.

**Test bắt buộc:** matrix role × permission; user bị deny; admin feature/quota pass; custom role không bypass; role unknown deny; đăng ký giả mạo `admin` vẫn ra `user`.

**Dự kiến chạm:** `packages/entitlements/src/` hoặc module authorization server-side mới trong `apps/web/src/lib/auth/`; `apps/web/src/app/api/auth/google/callback/route.ts`; tests của package/app bị chạm.

**Quay lại:** tắt resolver mới và dùng entitlement/role legacy; giữ schema mới và dữ liệu đã backfill. Không sửa ý nghĩa entitlement cũ mà không test tương thích.

## PR 3 — Quản lý role và user

**Mục tiêu:** actor có `roles.manage` quản lý role tùy chỉnh, cấu hình permission role user/custom; actor có `users.assign_role` gán role.

PR này cũng là nơi dual-write bắt buộc cho cả user mới và mọi thao tác đổi role hiện có. Bất kỳ PR nào bật đọc `role_id` phải phụ thuộc PR 3, qua hai SQL gate trong `decisions.md`, rồi bật bằng cờ cấu hình có thể tắt ngay.

**Chấp nhận được khi:**

- Chỉ actor được phép mới tạo role hoặc gán permission.
- Không sửa/xóa role admin, không xóa role user. Admin chỉ xóa role tùy chỉnh sau khi tất cả user đã được reassign.
- Không self-escalate; không gán quyền vượt khả năng delegate.
- Không thể demote/vô hiệu hóa admin cuối cùng; thao tác đồng thời vẫn để lại admin.
- Thay đổi role/permission ghi audit bằng actor ID, target ID, action và danh sách key; không ghi email/secret.
- **Chặn xoá/sửa role hệ thống + test denied-path.** Test bao gồm cả sửa và xóa; `ON DELETE RESTRICT` ở DB không thay thế kiểm tra này.

**Test bắt buộc:** allowed/denied API, update permissions, assign role, last-admin invariant với race/concurrency, built-in immutability, audit success.

**Dự kiến chạm:** `apps/web/src/app/app/` (nhóm Quản trị), route handlers/server actions và zod schemas trong `packages/protocol`; DB queries trong `@lst/db`; `apps/web/e2e/`/tests.

**Quay lại:** ẩn menu quản trị và trả API về 403; giữ role/permission records. Không tự động xóa role/user đã tạo.

## PR 4 — API metadata và nội dung cuộc họp có scope

**Mục tiêu:** tạo query/API server-side cho metadata `own/all` và content `own`; chặn admin đọc nội dung meeting thuộc owner khác.

**Chấp nhận được khi:**

- Metadata query admin không trả segments, translations, minutes, mã truy cập hoặc URL tham gia nguyên dạng.
- User query luôn owner-scoped trong SQL; admin metadata `all` cần permission.
- Admin được đọc nội dung meeting của chính mình như owner; bị deny khi đọc nội dung của owner khác.
- Audit lần đọc content và lần từ chối cross-owner; audit chỉ chứa ID/action/time/reason code.
- Input/filter validated bằng zod từ `@lst/protocol`; không log nội dung.

**Test bắt buộc:** user/admin own read pass; admin metadata all pass; admin cross-owner content denied; audit success/denial; metadata không chứa content fields; audit failure không trả body.

**Dự kiến chạm:** `apps/web/src/app/api/`, `apps/web/src/lib/`, `packages/protocol/src/`, `packages/db/src/schema.ts` nếu cần index, migration mới; route tests.

**Quay lại:** disable content endpoint trước; metadata list có thể vẫn hoạt động. Không xóa audit records.

## PR 5 — Persistence extension → realtime → DB → web

**Mục tiêu:** hoàn thiện persistence extension/realtime vào PostgreSQL để meeting, phụ đề, bản dịch và biên bản được phép chia sẻ có thể xem trong web; bổ sung khóa chống ghi trùng. `apps/realtime` tiếp tục là Node.js/Fastify service riêng, nhận publisher qua WebSocket `/v1/publish`; PostgreSQL là nguồn dữ liệu chuẩn.

**Chấp nhận được khi:**

- Luồng extension → realtime → PostgreSQL lưu meeting/content thực tế và API web đọc được theo owner/quyền share; không dùng mock.
- WebSocket xác thực cùng token phiên extension dùng cho API web; chỉ mở/resume meeting của owner khi share còn bật/live và server kiểm tra cả `publish.live` lẫn `share.pin_link`. Token đã thu hồi/hết hạn, meeting khác owner hoặc thiếu entitlement phải bị từ chối.
- Realtime lưu nội dung, event phục vụ replay và sequence trong cùng transaction; ACK sau commit. Sequence/meeting ID hỗ trợ retry/resume idempotent. Interim segment không lưu bền vững. Event replay hết hạn sau 24 giờ kể từ khi ghi, sau đó không được replay và phải được dọn khỏi DB; không thêm service để dọn.
- Cleanup issue #14 chạy lúc startup và mỗi 60 giây, tối đa 500 dòng/lượt. Kiểm thử PostgreSQL guarded: `corepack pnpm --filter @lst/realtime test:integration:local`; integration test dùng fixture synthetic và `EXPLAIN` trên 50.000 replay rows để xác nhận index expiry được dùng. Cleanup chỉ xóa replay rows đã hết hạn.
- Resume/retry meeting idempotent theo meeting ID/sequence.
- Usage event có source-event key duy nhất, units rõ ràng và không chứa transcript/minutes.
- Retry cùng source key không tăng usage hai lần; event và counter cập nhật transactionally hoặc rollup rebuild được.

**Test bắt buộc:** PostgreSQL persistence; duplicate event/retry; concurrent writes; DB rollback; synthetic meeting data; replay hết hạn và snapshot fallback; usage event không chứa PII/content, replay payload không rò vào log.

**Dự kiến chạm:** `apps/extension/src/`, `apps/realtime/src/`, `packages/db/src/schema.ts`, `packages/protocol/src/`, migration mới, tests realtime/db.

**Quay lại:** feature flag tắt writer/API mới; giữ event rows để phân tích; không drop cột source key sau khi ghi.

## PR 6 — Metrics API, timezone tài khoản và truy vấn ngày

**Mục tiêu:** tổng hợp STT, token LLM, meeting count cho own/all và tháng/khoảng ngày.

**Chấp nhận được khi:**

- Lưu UTC, hiển thị/chọn kỳ theo timezone tài khoản (mặc định UTC) rồi query `[start,end)` sau chuyển UTC.
- STT cộng giây thực tế rồi chia 60, không làm tròn từng phiên; LLM lấy `total_tokens`; meeting count theo `started_at`, gồm live.
- User chỉ xem usage own; admin all cần permission.
- Meeting count dựa theo định nghĩa `started_at` đã chốt; retry không đếm đôi.
- Query dùng usage events cho custom range; monthly counter chỉ là rollup/cache.
- Có index cho global range aggregation (`meetings.started_at/status`, `usage_events.kind/at`, và `usage_counters.feature_key/period` nếu rollup được dùng); `EXPLAIN` trên fixture dữ liệu xác nhận query range dùng index dự kiến.

**Test bắt buộc:** timezone/month boundaries và mặc định UTC, custom range crossing month, permission denial, user isolation/admin aggregation, STT interval dedupe, LLM `total_tokens`/missing token, live meeting count.

**Dự kiến chạm:** `apps/web/src/app/api/`, `apps/web/src/lib/`, `packages/protocol/src/`, `packages/db/src/schema.ts`/migration cho index, tests.

**Quay lại:** tắt dashboard metrics API/card; giữ events/counters. Không xóa metric events khi rollback code.

## PR 7 — AppShell và Dashboard

**Mục tiêu:** thay trang chào mừng `/app` bằng shell/sidebar, dashboard số liệu và menu role/entitlement-aware.

**Chấp nhận được khi:**

- Desktop/mobile layout có sidebar/collapsible drawer, active nav, focus/keyboard support.
- Menu role-admin chỉ hiện khi permission đúng; entitlement-denied hiển thị khóa + “Nâng cấp”; server vẫn guard.
- Dashboard dùng API thật; không có dữ liệu thì empty state, không số liệu mẫu.
- Admin thấy tổng all; user thấy own; admin entitlement status hiển thị không giới hạn nhưng vẫn có usage.

**Test bắt buộc:** e2e role matrix, no dead links, mobile layout, axe/WCAG 2.2 AA, locked-feature display, empty/loading/error states.

**Dự kiến chạm:** `apps/web/src/app/app/`, app shell components, UI packages nếu cần tái sử dụng, `apps/web/e2e/`.

**Quay lại:** giao diện dashboard cũ và cờ chuyển đổi đã được loại bỏ; không xóa API/role data.

## PR 8 — Danh sách và chi tiết cuộc họp

**Mục tiêu:** tạo tab live/ended và chi tiết thông tin, phụ đề/bản dịch, biên bản.

**Chấp nhận được khi:**

- Danh sách scope own/all theo permission; filter/pagination áp dụng server-side.
- Click item mở detail route; metadata và content được fetch theo permission riêng.
- Chủ cuộc họp có thể xem lại meeting đã kết thúc và phần nội dung đã publish, miễn là còn trong `history.retention_days`; phiên chỉ lưu cục bộ hoặc phần transcript có trước lúc chia sẻ không có trên web.
- Admin chỉ thấy metadata meeting người khác; admin đọc content meeting của mình như owner.
- Admin bỏ qua `history.retention_days`; user/custom role vẫn bị enforce phía server. Public share yêu cầu PIN riêng và entitlement phù hợp, chỉ cho phép đọc khi meeting live.

**Test bắt buộc:** own/all scope, live/ended, admin bypass và user bị retention deny, content permission denied/audited, public viewer đúng/sai PIN theo từng meeting và ended meeting bị từ chối, transcript/minutes không rò trong metadata response/log, axe/mobile.

**Dự kiến chạm:** `apps/web/src/app/app/meetings/`, `apps/web/src/app/api/`, `packages/protocol/src/`, các tests/e2e tương ứng.

**Quay lại:** disable meeting routes/navigation; giữ meeting/content/audit data nguyên trạng.

## PR 9 — Cấu hình URL web và đăng nhập Google trên extension

**Phụ thuộc:** đăng nhập Google và cấp token extension ở web; nền tảng realtime/persistence (PR 5 hoặc chức năng tương đương).

**Mục tiêu:** bỏ yêu cầu người dùng tự nhập địa chỉ realtime và token; cho phép đăng nhập extension bằng tài khoản Google hiện có trên web.

**Chấp nhận được khi:**

- `VITE_WEB_APP_URL` là tham số build-time, được kiểm tra rõ khi thiếu/sai định dạng và dùng để gọi web/auth endpoint; không nhúng secret vào bundle.
- Người dùng đăng nhập bằng Google và được gắn đúng tài khoản web; extension dùng token phiên có thời hạn thay vì lưu Google credential.
- Đăng nhập không phụ thuộc `publish.live` hay `share.pin_link`; sau đăng nhập hiển thị thông tin tài khoản, gói hiện tại và thao tác đăng xuất. Cùng token phiên được dùng cho API web và realtime, nhưng publish chỉ được phép sau các kiểm tra server-side ở PR 5/10.
- Có trạng thái đăng nhập, đăng xuất, hết hạn phiên và thông báo lỗi; thao tác local không yêu cầu đăng nhập.
- Luồng OAuth phù hợp với Chrome extension và không dựa vào việc chia sẻ cookie phiên web một cách ngầm định.

**Test bắt buộc:** login thành công/hủy/thất bại, tài khoản được ánh xạ đúng, token hết hạn/từ chối, URL thiếu/sai, đăng xuất xóa token; các luồng capture cục bộ vẫn chạy khi chưa đăng nhập.

**Dự kiến chạm:** `apps/extension/vite.config.ts`, cấu hình build, `apps/extension/src/options/`, `apps/extension/src/sidepanel/`, `apps/web/src/app/api/auth/`, `apps/web/src/lib/auth/`, protocol/tests liên quan.

**Quay lại:** tắt login extension; giữ đăng nhập web hiện có và hoạt động cục bộ của extension. Không ghi log token/credential.

## PR 10 — Chia sẻ tường minh từ extension

**Phụ thuộc:** PR 9 và publisher/persistence realtime.

**Mục tiêu:** thêm nút **Chia sẻ cuộc họp** để người dùng chủ động bật đồng bộ cho phiên đang chạy; capture không tự publish.

**Chấp nhận được khi:**

- Nút chỉ dùng được với phiên đang hoạt động. Chưa đăng nhập thì thông báo yêu cầu đăng nhập; thiếu `publish.live` hoặc `share.pin_link` thì thông báo không đủ quyền.
- Chỉ kiểm tra entitlement và tạo share khi người dùng bấm chia sẻ; không tự publish khi đăng nhập. API và realtime dùng cùng token phiên extension, không cấp publisher token riêng.
- Realtime kiểm tra phiên hợp lệ, owner, share live/đang bật và cả hai entitlement khi handshake/resume. Protocol 1–2 kiểm tra lại phiên/entitlement trên kết nối đang mở; protocol 3 trở lên chỉ áp dụng thay đổi khi kết nối lại. Trạng thái meeting/share và revision vẫn được kiểm tra trên kết nối publisher.
- Server là nơi quyết định quyền; các nhánh denied không tạo share, không mở publisher và không gửi transcript ra web. Phiên ghi âm cục bộ vẫn tiếp tục.
- Khi được phép, server tạo/định danh meeting, tạo PIN CSPRNG 6–12 chữ số, lưu PIN gốc cùng hash có salt và trả link/PIN cho owner. Retry cùng `clientMeetingId` kể cả đồng thời hoặc mất response trả cùng meeting/slug/PIN khi share vẫn live; không kích hoạt lại share ended/thu hồi.
- Giới hạn đọc PIN gốc cho owner đã xác thực; không đưa PIN/token vào log, URL hoặc metadata công khai. Giữ PIN gốc cả sau khi share kết thúc/thu hồi; áp dụng chính sách DB/backup cho dữ liệu thông thường theo decisions. Không triển khai đổi PIN.
- Migration additive; theo quyết định đã duyệt khi chưa có người dùng, cập nhật web/realtime/extension đồng bộ sang HTTP/auth mới, không hỗ trợ publisher token cũ. WebSocket vẫn nhận wire 1/2 theo `MIN_SUPPORTED_PROTOCOL`. Không có luồng khôi phục PIN cũ; request chứa `legacyPin` bị từ chối. Share chỉ có hash nhưng thiếu PIN gốc trả conflict, không đổi PIN/nới quyền. Không sửa migration đã áp dụng.
- Xử lý endpoint web hiện có thể ghi đè `pinHash`: bảo đảm PIN gốc và hash nhất quán, không âm thầm đổi PIN; thiết kế tương thích và kế hoạch rollout/rollback trước khi thay đổi hành vi.
- Chỉ gửi segment phát sinh sau khi server chấp nhận chia sẻ; không đồng bộ ngược transcript đã có trước đó trong phiên.
- Lỗi tạo share/kết nối được hiển thị rõ và có thể thử lại mà không tạo meeting/share trùng.

**Test bắt buộc:** chưa đăng nhập, thiếu từng entitlement, token hết hạn/thu hồi và kết nối đang mở, cross-owner, share không live, server lỗi, PIN server tạo và trả lại nhất quán khi retry/đồng thời, PIN viewer sai và không rò qua log/metadata, từ chối input khôi phục PIN cũ và share hash-only mà không ghi đè dữ liệu, không đổi PIN/không lệch hash qua các endpoint, tương thích wire 1/2, capture không tự publish, stop capture và không gửi content trước khi cấp quyền.

**Dự kiến chạm:** `apps/extension/src/sidepanel/`, `apps/extension/src/background/`, `apps/extension/src/background/publisher.ts`, `apps/web/src/app/api/meetings/`, `apps/realtime/src/`, `packages/protocol/src/` và tests.

**Quay lại:** tắt nút/endpoint share mới; capture local tiếp tục hoạt động và không tự bật lại publisher.

## PR 10a — Tạm dừng và tiếp tục chia sẻ, giữ nguyên meeting

**Phụ thuộc:** PR 10 và publisher/persistence realtime. Đây là task mới, không coi pause/resume đã có trong PR 10.

**Mục tiêu:** thêm điều khiển dừng/tiếp tục chia sẻ độc lập với capture; bật/tắt nhiều lần vẫn là một meeting, cùng link và PIN.

**Nghiệp vụ đã chốt:**

- **Dừng chia sẻ** là tạm dừng publish, không dừng capture local, không đặt meeting thành `ended`, không thu hồi share.
- **Tiếp tục chia sẻ** chỉ do owner chủ động yêu cầu, giữ `ownerId + clientMeetingId`, meeting ID, slug và PIN. Pause/resume không tạo meeting mới, không tăng số meeting thống kê; meeting paused vẫn live và vẫn chiếm một slot `meetings.live_concurrent` theo cách đếm hiện tại.
- Viewer được giữ/xem lại nội dung đã chia sẻ trước khi pause, không nhận nội dung phát sinh trong khoảng paused. Event đã được nhận để phát sớm trước pause có thể vẫn đang đến viewer protocol 3 trở lên. Khi resume, viewer nhận tiếp mà không nhập lại PIN hoặc reload nếu quyền xem còn hợp lệ.
- Không gửi bù nội dung phát sinh trong lúc paused. Mỗi lần resume thiết lập mốc consent mới; segment bắt đầu trước mốc này nhưng finalize muộn và bản dịch/nội dung phụ thuộc không được gửi lọt.
- Dừng capture, đóng tab đang capture hoặc đăng xuất vẫn đi qua luồng kết thúc meeting thật hiện có; không chuyển ngầm các thao tác này thành pause. Meeting ended, share revoked/hết hạn hoặc mất quyền không được resume.

**Các bước thực hiện:**

1. **10a.1 — Hợp đồng và lưu trạng thái:** bổ sung schema dùng chung trong `@lst/protocol` cho trạng thái/lệnh pause/resume và lifecycle event. Trạng thái chia sẻ `active/paused` là dữ liệu bền vững riêng, không dùng `meeting.status=ended` hoặc `share.enabled=false` để biểu diễn pause. Có revision/epoch để phân biệt request, publisher và event cũ. Nếu cần schema DB, sinh migration additive, kiểm thử nâng cấp và giữ nguyên trạng thái/dữ liệu share hiện có; không sửa migration đã áp dụng.
2. **10a.2 — API điều khiển:** tái sử dụng authentication middleware, validate bằng zod, chỉ owner được điều khiển. Start/resume kiểm tra cả `publish.live` và `share.pin_link`; pause là thao tác cleanup đã xác thực/kiểm tra owner, không bắt owner phải còn entitlement mới được dừng. Các thao tác idempotent; request cũ không được đảo ngược lần chuyển trạng thái mới hơn. Có cách đọc trạng thái chuẩn để extension khôi phục UI. API create/retry không tự resume một meeting đang paused.
3. **10a.3 — Realtime và ranh giới dữ liệu:** chặn publish ở server khi paused, kể cả interim và event đang xếp hàng. Chuyển trạng thái và ghi event dùng cùng thứ tự khóa/transaction; sau xác nhận pause, không commit nội dung từ publisher/revision cũ. Resume giữ sequence đã commit, không reuse sequence cho nội dung khác. Lưu chuyển trạng thái có ID/revision và thời gian server để PR 11 phát/replay thông báo mà không bỏ sót hoặc ghi log trùng.
4. **10a.4 — Lifecycle và lỗi:** giữ nguyên luồng `meeting.end` và fallback kết thúc hiện tại. Không đổi ngữ nghĩa endpoint `/api/extension/share/stop` đang được stop capture/logout dùng thành pause; dùng lệnh/endpoint riêng hoặc version rõ ràng. Khi DB lỗi, fail closed; mất response phải đọc lại/retry idempotent, không báo đã pause/resume thành công khi chưa xác nhận. Mất socket không tự được xem là owner đã pause.

**Tiến độ 10a.1:** Hợp đồng HTTP bắt buộc revision; test protocol 1/2 và test nâng cấp migration `0008` → `0009` trên Neon test đã đạt. Không chạy migration production trong lượt kiểm thử này. Việc ghi lifecycle event bền vững và nghiệm thu luồng đầy đủ thuộc 10a.3–10a.4.

**Tiến độ 10a.2:** API điều khiển và đọc trạng thái đã có; test web và test giao dịch trên Neon test bao phủ quyền, revision, request song song, create/retry khi paused và dữ liệu share không đổi. Kết quả này chưa nghiệm thu ranh giới publish realtime, lifecycle hay UI; không phát hành tính năng trước khi hoàn thành 10a.3–10a.4.

**Tiến độ 10a.3:** Đã bổ sung lifecycle trong transaction và đối chiếu nhận dạng event để từ chối xung đột sequence; event cũ không có nhận dạng bị từ chối. Test nâng cấp migration, transaction web và cạnh tranh publisher/revision đã đạt trên PostgreSQL Neon test (auth và entitlement của test web dùng mock). Replay/SSE và đồng bộ extension vẫn thuộc các task tiếp theo; chưa phát hành pause/resume trước khi hoàn thành 10a.4 và 10b.

**Tiến độ 10a.4:** Đã giữ `meeting.end` và fallback stop, xác minh stop meeting paused trên Neon test, đối chiếu trạng thái khi response không chắc chắn và kiểm thử lỗi/cạnh tranh trong extension. Dấu cleanup chỉ tồn tại trong phiên trình duyệt; chưa nghiệm thu UI, viewer SSE/replay hoặc end-to-end, không phát hành trước 10b và PR 11.

**Test bắt buộc:** owner/cross-owner, chưa đăng nhập, thiếu từng entitlement khi resume, owner vẫn dừng được khi quyền publish vừa bị thu hồi; pause/resume lặp lại và song song, stale request/revision, nhiều publisher và queued/in-flight event; DB lỗi/timeout/mất response; không commit nội dung revision cũ sau pause hoặc backfill nội dung paused khi resume, đồng thời kiểm tra giới hạn event phát sớm đang trên đường tới viewer protocol 3 trở lên; cùng meeting/slug/PIN và đúng số meeting/quota sau nhiều lần bật/tắt; ended/revoked/expired không bị hồi sinh; stop capture/logout khi paused vẫn kết thúc được meeting; upgrade migration và kiểm thử transaction trên PostgreSQL test.

**Dự kiến chạm:** `packages/protocol`, `packages/db` nếu cần migration additive, API extension/share ở web, `apps/realtime`, logic publisher/background extension và tests. Không đổi auth, billing hoặc giá trị entitlement; không thêm service/broker.

**Quay lại:** ngừng đường pause/resume và publisher trước khi quay về service cũ không hiểu trạng thái paused; giữ schema/dữ liệu mới. Không để bản cũ nhận publish chỉ vì meeting vẫn live/share vẫn enabled.

## PR 10b — UX màn hình Chia sẻ extension và panel hẹp

**Phụ thuộc:** PR 10a cho trạng thái và điều khiển thực; phần bố cục có thể làm độc lập trước. Không phát hành nút dừng trước khi backend thực sự chặn publish.

**Mục tiêu:** hiển thị đúng hành động theo trạng thái, thêm dừng/tiếp tục và luôn đọc được URL/PIN dưới QR.

**Chấp nhận được khi:**

| Trạng thái                          | Hành động trên màn hình                                                                |
| ----------------------------------- | -------------------------------------------------------------------------------------- |
| Chưa chia sẻ                        | Hiện **Chia sẻ cuộc họp**, chỉ dùng được khi capture đang hoạt động                    |
| Đang tạo/kết nối                    | Hiện tiến trình, khóa thao tác lặp; không cho tạo share thứ hai                        |
| Đang chia sẻ                        | Ẩn **Chia sẻ cuộc họp**, hiện **Dừng chia sẻ**, giữ QR/link/PIN                        |
| Đang dừng                           | Khóa thao tác và thông báo đang xác nhận; chưa báo đã dừng thành công                  |
| Đã tạm dừng                         | Hiện **Tiếp tục chia sẻ**, giữ nguyên QR/link/PIN và thông báo đang tạm dừng           |
| Mất kết nối/lỗi                     | Hiện lỗi và thao tác thử lại phù hợp; không coi mất mạng là pause hoặc tạo meeting mới |
| Meeting đã kết thúc/không còn quyền | Không cho tiếp tục; hướng dẫn phù hợp, không bật lại share đã revoked/expired          |

- Trạng thái lấy từ background kết hợp dữ liệu server, không dựa riêng vào DOM hoặc `hasPublisher()`. Đóng/mở panel, đổi tab nội bộ hoặc service worker khởi động lại không hiện nhầm nút tạo share cho meeting đang chia sẻ. Đọc trạng thái không tự mở publisher hay tạo share.
- Pause chặn forwarding local ngay khi thao tác bắt đầu; chỉ hiển thị paused đã xác nhận sau khi server commit. Nếu không xác nhận được, giữ local không gửi và hiển thị lỗi/trạng thái cần đối soát; không tự nối lại hoặc gửi nội dung tích lũy.
- Thứ tự bố cục cố định theo chiều dọc: **QR → đường dẫn chia sẻ → mã PIN**. Thay input URL một dòng nếu cần để URL đầy đủ được xuống dòng; không ellipsis, cắt nội dung hoặc bắt cuộn ngang để đọc.
- Kiểm tra panel rộng **280, 320, 360 và 600 px**, URL dài và PIN tối đa 12 chữ số: không tràn ngang, không che nội dung/nút; QR giữ tỷ lệ vuông, thao tác sao chép URL vẫn giữ nguyên giá trị.
- Nút và nội dung có nhãn, keyboard/focus rõ; trạng thái được thông báo phù hợp với screen reader. Không đưa PIN vào QR/URL hoặc log; QR chỉ mã hóa đường dẫn viewer.

**Test bắt buộc:** state/action matrix, ẩn nút khi đang share, chống double-click; pause/resume thành công/lỗi và mất response; khôi phục hiển thị khi mở lại panel; không dừng capture khi pause; giữ link/PIN; browser kiểm tra bố cục đủ các width bằng phép đo overflow và đọc được toàn bộ URL, copy đúng URL, keyboard và axe.

**Kiểm tra đã chạy:** `corepack pnpm --filter @lst/extension test:e2e` đã build extension và chạy 3 Playwright synthetic browser checks trên Chromium tại các width 280, 320, 360 và 600 px; kiểm tra copy exact, thứ tự QR → URL → PIN, không overflow, lifecycle active/paused/error/reconnecting, double-submit, reopen, missing response, keyboard/focus và axe WCAG 2.2 AA. Các kết quả đã pass. Môi trường này chưa chạy Chrome extension MV3 thật, Deepgram/realtime thật hoặc `chrome.permissions`/clipboard thật; các integration đó thuộc issue #16.

**Dự kiến chạm:** `apps/extension/src/sidepanel/{index.html,main.ts,styles.css}`, `src/lib/messages.ts`, background/store/publisher và tests; README luồng chia sẻ.

**Quay lại:** tắt UI pause/resume đồng bộ với backend; giữ capture local. Không tự chuyển paused thành active khi rollback.

## Issue #16 — nghiệm thu V1 share/pause/replay/stop

**Bổ sung kiểm tra tập trung:** guarded PostgreSQL integration phủ chuỗi share → paused reload → resume → end với cùng owner, meeting, link và PIN. Kiểm tra chỉ tạo một meeting/share, giữ quota một slot, giữ snapshot trước pause, không thay PIN/link, lifecycle pause/resume theo revision và `afterSeq`, cùng từ chối share sau end.

**Coverage đã có và được dùng cho cổng nghiệm thu:**

- Extension: outbox, lost ACK, reconnect/replay, bounded retry, failed stop, terminal ACK và giữ local capture trong unit tests.
- Realtime: replay/snapshot, lifecycle ordering/deduplication, stop API terminal polling, protocol 1–2 vs 3+, mất subscriber và preview event.
- Web/PostgreSQL: retry/dedup meeting và PIN, quota, pause/resume transaction, lifecycle rollback, owner/ended/share denials và viewer PIN/grant.
- Browser: 3 Playwright synthetic checks trên Chromium cho layout 280/320/360/600 px, copy exact, keyboard/focus và axe WCAG 2.2 AA.

**Kết quả kiểm tra 2026-12-30:**

- `@lst/web lint`: pass.
- `@lst/web typecheck`: pass.
- `@lst/web test`: pass, 196 unit tests.
- `@lst/realtime lint`: pass.
- `@lst/realtime typecheck`: pass.
- `@lst/realtime test` focused: pass, 80 tests.
- `@lst/realtime build`: pass.
- `@lst/extension lint`: pass.
- `@lst/extension typecheck`: pass.
- `@lst/extension test`: pass, 90 tests.
- `@lst/extension test:e2e`: pass, 3 Chromium/Axe checks.

**Không thể xác nhận trong môi trường hiện tại:**

- PostgreSQL integration Neon bị từ chối auth trong `.env.test.local`; 19 web/realtime integration checks không chạy.
- Docker Desktop/PostgreSQL local không chạy, nên không thể fallback sang local provider.
- Không chạy Chrome extension MV3 thật, Deepgram hoặc đa-process/service thật.
- Kết quả guarded PostgreSQL phải được ghi lại khi database test có credentials hợp lệ.

## PR 11 — PIN viewer chỉ truy cập khi live

**Phụ thuộc:** PR 10, PR 10a (trạng thái/lifecycle) và viewer/share API hiện có. Nghiệm thu end-to-end cùng UI PR 10b.

**Mục tiêu:** bảo đảm link + PIN chỉ cho người xem không đăng nhập truy cập cuộc họp đang live; phát nội dung mới qua SSE; kết thúc phiên thì thu hồi quyền xem công khai. Chủ cuộc họp vẫn xem lịch sử riêng trong `/app/meetings` theo retention.

**Cấu trúc viewer:** `_components/shared-meeting.tsx` điều phối truy cập; `_components/viewer-access.tsx` hiển thị trạng thái/PIN; `_hooks/use-viewer-stream.ts` sở hữu dữ liệu và kết nối của phiên đã mở. Timeline, thông tin cuộc họp và các hàm sắp xếp/tên speaker được tách riêng để tái sử dụng. Các kiểm tra PIN và entitlement vẫn thuộc API server. Quy ước đặt tên và tổ chức web nằm trong [web-architecture.md](../web-architecture.md).

**Chấp nhận được khi:**

- Viewer vẫn không yêu cầu đăng nhập, nhưng luôn yêu cầu PIN 6–12 chữ số hợp lệ của đúng cuộc họp để xem nội dung.
- Liên kết chia sẻ còn hiệu lực của cuộc họp đã kết thúc hiển thị màn hình kết thúc ngay, không cần PIN; API trạng thái không trả tiêu đề, nội dung hoặc grant. Liên kết bị tắt, hết hạn, thiếu PIN hoặc không còn entitlement không tiết lộ trạng thái này. Nếu không kiểm tra được trạng thái, viewer báo lỗi và cho thử lại.
- Sau khi PIN hợp lệ, server cấp quyền xem ngắn hạn, chỉ đọc, giới hạn theo meeting; PIN/access token không nằm trong URL hoặc log.
- Tối đa một instance/một process realtime, kể cả khi rollout. Viewer protocol 3 trở lên có thể nhận nội dung qua SSE trước DB commit; viewer protocol 1–2 nhận sau commit. Event phát sớm có thể mất và không dùng làm cursor bền vững. Không bổ sung Redis Pub/Sub, broker hoặc service khác cho luồng này.
- Viewer nhận snapshot nhất quán cùng watermark `meetings.last_seq` trong transaction PostgreSQL `REPEATABLE READ`; meeting/share, segments, translations, speakers và summary/minutes cùng mốc. Đăng ký subscriber trước snapshot, replay bắt đầu sau watermark và event queued/replayed không lớn hơn watermark bị loại trùng. Cursor cũ hoặc replay đã hết hạn được bao phủ bằng snapshot mới; preview không có SSE ID và không tăng cursor bền vững.
- Khi event không phát được hoặc luồng mất tính liên tục, ngắt SSE để client reconnect và đồng bộ lại; hàng đợi subscriber tối đa 64 event, socket buffer tối đa 256 KiB. Lỗi đồng bộ chỉ log mã an toàn, gửi lỗi SSE rồi đóng; extension/viewer tự reconnect sau service restart và hiển thị trạng thái kết nối.
- Publisher kiểm tra trạng thái meeting/share và revision định kỳ và trước event. Protocol 1–2 kiểm tra liên tục phiên, entitlement và grant viewer; protocol 3 trở lên chỉ kiểm tra các quyền này khi kết nối. Lỗi kiểm tra đang được thực hiện phải ngừng cấp nội dung.
- Server từ chối trước khi trả metadata/content nếu PIN sai, share không hợp lệ, entitlement không còn hợp lệ hoặc meeting đã ended; không dựa vào trạng thái UI phía client.
- Viewer đang mở bị ngắt hoặc không nhận thêm nội dung khi meeting kết thúc; reload/reconnect sau khi ended cũng bị từ chối, kể cả share cũ có cờ cho phép xem transcript sau họp.
- Viewer đang mở giữ nội dung đã nhận và hiển thị trạng thái kết thúc. Trên màn hình rộng, thanh chia có thể kéo hoặc điều chỉnh bằng bàn phím giữa timeline và thông tin cuộc họp; màn hình nhỏ xếp dọc. Danh sách speaker hiển thị dạng tag; số viewer là số kết nối trên process realtime, không phải số người duy nhất. Khu vực Tóm tắt & Biên bản chỉ hiển thị nội dung sẵn có, công cụ tạo nội dung sẽ bổ sung sau.
- **Bổ sung theo PR 10a/10b:** phân biệt meeting live đang chia sẻ, live nhưng paused, và ended/revoked/expired. Khi paused và quyền/PIN còn hợp lệ, viewer giữ snapshot đã nhận và người mở/reload link vẫn xem được snapshot trước pause; không nhận hoặc replay nội dung local phát sinh trong lúc paused.
- Viewer hiển thị thông báo và dòng log nghiệp vụ có thời gian cho **Chia sẻ đã tạm dừng/đóng**, **Chia sẻ đã tiếp tục**, **Cuộc họp đã kết thúc**. Chỉ dùng trạng thái ended khi meeting thực sự kết thúc, không đổi meeting thành ended để thể hiện pause. Đây là log trên UI, không ghi nội dung/PIN/token vào console hoặc log server.
- SSE khi paused vẫn nhận được lifecycle/control event (hoặc reconnect an toàn vào chế độ chỉ-control). Resume phải thông báo và tiếp tục nhận dữ liệu mới tự động, không reload/nhập lại PIN nếu grant vẫn hợp lệ. Grant được kiểm tra lại khi kết nối; protocol 3 trở lên không kiểm tra lại grant trên kết nối đang mở. Không phát lại transcript cục bộ thuộc khoảng pause.
- Lifecycle event và content dùng thứ tự/revision bền vững, nhận snapshot/replay không mất hoặc nhân đôi dòng log. Thay đổi pause/resume từ API web phải đến được viewer cả khi không có event transcript; giữ cơ chế một process và fail closed với các kiểm tra DB được thực hiện.
- Trang chi tiết riêng của owner tiếp tục tuân theo permission và `history.retention_days`; thay đổi này chỉ giới hạn public viewer.

**Test bắt buộc:** PIN đúng/sai, meeting live/paused/ended, entitlement thu hồi, link/PIN bị từ chối sau khi kết thúc, nhiều viewer nhận event trên một process không reload, snapshot/stream race không mất hoặc trùng event, lỗi phát event và subscriber chậm, restart/reconnect/replay hoặc snapshot fallback, viewer đang mở khi stop, không rò content qua lỗi/metadata/API, retention của owner không đổi. Thêm chuỗi nhiều lần share → pause → resume → end: giữ snapshot khi paused, mở/reload link khi paused, nhận thông báo/log đúng thứ tự không trùng, không backfill nội dung thuộc khoảng pause và resume không reload. Kiểm tra grant hết hạn/thu hồi khi kết nối lại và sự khác biệt giữa protocol 1–2 và 3 trở lên với kết nối đang mở.

**Dự kiến chạm:** `apps/web/src/app/m/[slug]/`, `apps/web/src/app/api/public/meetings/`, `apps/realtime/src/`, protocol/tests/e2e.

**Quay lại:** tắt public viewer hoặc route share mới; không nới quyền lịch sử owner hay các kiểm tra entitlement khác.

## Điều kiện thứ tự

- Thứ tự triển khai: PR tài liệu (bước 0), PR 1a (harness), PR 1b (schema/migration); dừng chờ duyệt sau từng PR.
- PR 1b và các PR sau giữ enum/cột cũ; không drop/rename dữ liệu. Không ngừng dual-write cho đến task contract riêng.
- PR 3 dual-write cả tạo user mới và đổi role; PR bật đọc `role_id` phụ thuộc PR 3 và chỉ bật sau hai SQL gate trong `decisions.md`, bằng cờ cấu hình có thể tắt ngay.
- PR 4 phải luôn chặn admin đọc content meeting của owner khác.
- PR 5 ingest qua WebSocket `/v1/publish`; event có sequence bền vững trong PostgreSQL và ACK sau commit. PR 10 dùng chung token phiên extension cho web/realtime và thực thi kiểm tra quyền phía server.
- PR 6 cần PR 5; units và kỳ báo cáo được định nghĩa trong `usage-metrics.md`.
- PR 7/8 chỉ hiển thị trạng thái mà API server thực sự hỗ trợ.
- Thứ tự phần mở rộng: **PR 9 → PR 10 → PR 10a → PR 10b → nghiệm thu PR 11**. Bố cục QR/URL/PIN của PR 10b có thể làm song song PR 10a; PR 11 có thể phát triển sau khi chốt hợp đồng PR 10a. Chỉ coi đầy đủ yêu cầu dừng/tiếp tục khi extension, API/realtime và viewer cùng vượt E2E; PR 11 không thay đổi lịch sử owner.
