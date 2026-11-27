# Lộ trình PR V1

Mỗi mục dưới đây là **một PR độc lập**. Các PR không được bỏ test denied-path cho permission/entitlement. Mọi migration sinh bằng `corepack pnpm --filter @lst/db db:generate`; không sửa migration đã áp dụng bằng tay. Chiến lược ưu tiên additive/backfill; không drop cột `users.role` enum trong V1 rollout đầu.

## PR 1 — Role schema tương thích

**Mục tiêu:** bổ sung bảng role/permission và liên kết user-role mà chưa làm hỏng app cũ.

**Chấp nhận được khi:**

- Có role hệ thống `user/admin` với stable key; seed lặp lại an toàn.
- `users.role_id` nullable có FK/index; mọi user hiện tại được backfill đúng theo enum cũ.
- Hướng dẫn vận hành nêu rõ operator gán user đầu tiên thành admin trực tiếp trong DB sau đăng ký; không tạo bootstrap UI.
- Cột enum `users.role` và enum PostgreSQL cũ vẫn còn; dữ liệu hiện có không bị xóa/đổi tên.
- Có quy tắc giữ role admin cuối cùng và role built-in không thể xóa ở tầng domain/API sau rollout.
- Hướng dẫn vận hành nêu rõ operator gán user đầu tiên thành admin trực tiếp trong DB sau đăng ký; không tạo bootstrap UI.

**Test bắt buộc:** migration trên DB mới; upgrade từ schema hiện tại có cả user/admin; backfill/re-run idempotent; rollback ứng dụng cũ đọc cột enum.

**Dự kiến chạm:** `packages/db/src/schema.ts`, migration mới trong `packages/db/drizzle/`, `packages/db/tests/`.

**Quay lại:** rollback app sang đọc enum cũ; giữ bảng/cột mới để tránh mất mapping. Không chạy down migration drop cột/bảng. Việc dọn enum/cột là PR riêng cần phê duyệt.

## PR 2 — Permission catalog và server resolver

**Mục tiêu:** khai báo permission key cố định, resolve role/scope phía server, đặt user mới vào role `user`.

**Chấp nhận được khi:**

- Unknown permission default deny; không nhận key tùy ý từ request/DB.
- Role admin không chỉnh permission; user permissions có thể cấu hình; custom role mặc định không có quyền.
- Built-in admin bypass entitlement chỉ qua effective entitlement server-side; mọi feature endpoint vẫn gọi `requireFeature`/`requireQuota`.
- Custom role/user không nhận bypass package chỉ vì có quyền quản trị.
- Chỉ được delegate permission mà actor đang có; `roles.manage` không cho cấu hình/cấp permission ngoài tập quyền delegate được.
- Đăng ký OAuth không nhận role từ client; luôn gán `user`.

**Test bắt buộc:** matrix role × permission; user bị deny; admin feature/quota pass; custom role không bypass; role unknown deny; đăng ký giả mạo `admin` vẫn ra `user`.

**Dự kiến chạm:** `packages/entitlements/src/` hoặc module authorization server-side mới trong `apps/web/src/lib/auth/`; `apps/web/src/app/api/auth/google/callback/route.ts`; tests của package/app bị chạm.

**Quay lại:** tắt resolver mới và dùng entitlement/role legacy; giữ schema mới và dữ liệu đã backfill. Không sửa ý nghĩa entitlement cũ mà không test tương thích.

## PR 3 — Quản lý role và user

**Mục tiêu:** actor có `roles.manage` quản lý role tùy chỉnh, cấu hình permission role user/custom; actor có `users.assign_role` gán role.

**Chấp nhận được khi:**

- Chỉ actor được phép mới tạo role hoặc gán permission.
- Không sửa/xóa role admin, không xóa role user. Admin chỉ xóa role tùy chỉnh sau khi tất cả user đã được reassign.
- Không self-escalate; không gán quyền vượt khả năng delegate.
- Không thể demote/vô hiệu hóa admin cuối cùng; thao tác đồng thời vẫn để lại admin.
- Thay đổi role/permission ghi audit bằng actor ID, target ID, action và danh sách key; không ghi email/secret.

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

- PR 1 phải triển khai tương thích và giữ enum/cột cũ; không drop/rename data.
- PR 4 phải luôn chặn admin đọc content meeting của owner khác.
- PR 5 phải xác định source ingest thật; hiện realtime main dùng `denyAllDeps`.
- PR 6 cần PR 5; units và kỳ báo cáo được định nghĩa trong `usage-metrics.md`.
- PR 7/8 chỉ hiển thị trạng thái mà API server thực sự hỗ trợ.
