# Lộ trình PR V1

Mỗi mục dưới đây là **một PR độc lập**. Các PR không được bỏ test denied-path cho permission/entitlement. Mọi migration sinh bằng `corepack pnpm --filter @lst/db db:generate`; không sửa migration đã áp dụng bằng tay. Chiến lược ưu tiên additive/backfill; không drop cột `users.role` enum trong V1 rollout đầu.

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

**Mục tiêu:** hoàn thiện persistence extension/realtime vào DB để meeting, phụ đề, bản dịch và biên bản được phép chia sẻ có thể hiển thị trên web; bổ sung khóa chống ghi trùng.

**Chấp nhận được khi:**

- Luồng extension → realtime → DB lưu meeting/content thực tế và API web đọc được theo owner/quyền share; public viewer xác thực mã riêng theo meeting; không dùng mock.
- Resume/retry meeting idempotent theo meeting ID/sequence.
- Usage event có source-event key duy nhất, units rõ ràng và không chứa transcript/minutes.
- Retry cùng source key không tăng usage hai lần; event và counter cập nhật transactionally hoặc rollup rebuild được.

**Test bắt buộc:** PostgreSQL persistence; duplicate event/retry; concurrent writes; DB rollback; synthetic meeting data; không có PII/content trong event payload.

**Dự kiến chạm:** `apps/extension/src/`, `apps/realtime/src/`, `apps/worker/src/`, `packages/db/src/schema.ts`, `packages/protocol/src/`, migration mới, tests realtime/worker/db.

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

**Quay lại:** feature flag/route fallback về trang `/app` hiện tại; API/role data không bị xóa.

## PR 8 — Danh sách và chi tiết cuộc họp

**Mục tiêu:** tạo tab live/ended và chi tiết thông tin, phụ đề/bản dịch, biên bản.

**Chấp nhận được khi:**

- Danh sách scope own/all theo permission; filter/pagination áp dụng server-side.
- Click item mở detail route; metadata và content được fetch theo permission riêng.
- Admin chỉ thấy metadata meeting người khác; admin đọc content meeting của mình như owner.
- Admin bỏ qua `history.retention_days`; user/custom role vẫn bị enforce phía server. Public share yêu cầu mã truy cập riêng cho từng meeting và entitlement phù hợp.

**Test bắt buộc:** own/all scope, live/ended, admin bypass và user bị retention deny, content permission denied/audited, public viewer đúng/sai mã theo từng meeting, transcript/minutes không rò trong metadata response/log, axe/mobile.

**Dự kiến chạm:** `apps/web/src/app/app/meetings/`, `apps/web/src/app/api/`, `packages/protocol/src/`, các tests/e2e tương ứng.

**Quay lại:** disable meeting routes/navigation; giữ meeting/content/audit data nguyên trạng.

## Điều kiện thứ tự

- Thứ tự triển khai: PR tài liệu (bước 0), PR 1a (harness), PR 1b (schema/migration); dừng chờ duyệt sau từng PR.
- PR 1b và các PR sau giữ enum/cột cũ; không drop/rename dữ liệu. Không ngừng dual-write cho đến task contract riêng.
- PR 3 dual-write cả tạo user mới và đổi role; PR bật đọc `role_id` phụ thuộc PR 3 và chỉ bật sau hai SQL gate trong `decisions.md`, bằng cờ cấu hình có thể tắt ngay.
- PR 4 phải luôn chặn admin đọc content meeting của owner khác.
- PR 5 ingest qua WebSocket `/v1/publish`; token opaque 1 giờ được cấp sau khi kiểm tra entitlement, event có sequence bền vững trong PostgreSQL.
- PR 6 cần PR 5; units và kỳ báo cáo được định nghĩa trong `usage-metrics.md`.
- PR 7/8 chỉ hiển thị trạng thái mà API server thực sự hỗ trợ.
