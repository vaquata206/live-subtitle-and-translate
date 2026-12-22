# Lộ trình PR V1

Mỗi mục dưới đây là **một PR độc lập**. Các PR không được bỏ test denied-path cho permission/entitlement. Mọi migration sinh bằng `corepack pnpm --filter @lst/db db:generate`; không sửa migration đã áp dụng bằng tay. Chiến lược ưu tiên additive/backfill; không drop cột `users.role` enum trong V1 rollout đầu.

## Theo dõi tính năng chia sẻ cuộc họp

Trạng thái dưới đây chỉ áp dụng cho phạm vi chia sẻ realtime, không khẳng định các PR khác đã được nghiệm thu.

| Công việc                                                   | Trạng thái                          | Ghi chú                                                                                                                                    |
| ----------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Rà soát hợp đồng hiện tại và ghi nhận quyết định PIN/replay | Hoàn tất                            | Quyết định và runbook trong [decisions.md](./decisions.md); chưa triển khai DB thật.                                                       |
| Đăng nhập extension, ingest và lịch sử owner (PR 5/9)       | Nền tảng đã có                      | Đã có OAuth/token phiên chung, ingest và API owner; replay/SSE còn thuộc PR 11.                                                            |
| Thiết kế chuyển tiếp API/auth và kế hoạch rollout           | Đã duyệt thiết kế                   | Chưa có người dùng: thay đồng bộ HTTP/auth mới, giữ WS wire 1/2; không giữ publisher token cũ. Runbook/rollback trong decisions.           |
| Chia sẻ và PIN phía server (PR 10)                          | Đã triển khai code — chờ nghiệm thu | Server PIN bất biến, token phiên chung, consent/revocation và regression tests; cần chạy PostgreSQL integration/a11y và qua cổng vận hành. |
| Replay và viewer SSE (PR 5/11)                              | Chưa hoàn tất                       | Viewer hiện chỉ nhận snapshot, chưa có event log replay đầy đủ/SSE.                                                                        |
| Chính sách vận hành trước rollout                           | ROLLOUT BLOCKED                     | Chưa chốt thời hạn/xóa PIN và backup; đã duyệt kiểm tra publisher mỗi 5 giây + trước event, fail closed. Replay thuộc PR 11.               |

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
- Resume/retry meeting idempotent theo meeting ID/sequence.
- Usage event có source-event key duy nhất, units rõ ràng và không chứa transcript/minutes.
- Retry cùng source key không tăng usage hai lần; event và counter cập nhật transactionally hoặc rollup rebuild được.

**Test bắt buộc:** PostgreSQL persistence; duplicate event/retry; concurrent writes; DB rollback; synthetic meeting data; replay hết hạn và snapshot fallback; usage event không chứa PII/content, replay payload không rò vào log.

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
- Realtime kiểm tra phiên hợp lệ, owner, share live/đang bật và cả hai entitlement khi handshake/resume; đóng kết nối đang mở nếu phiên hết hạn/bị thu hồi, quyền bị thu hồi hoặc meeting kết thúc.
- Server là nơi quyết định quyền; các nhánh denied không tạo share, không mở publisher và không gửi transcript ra web. Phiên ghi âm cục bộ vẫn tiếp tục.
- Khi được phép, server tạo/định danh meeting, tạo PIN CSPRNG 6–12 chữ số, lưu PIN gốc cùng hash có salt và trả link/PIN cho owner. Retry cùng `clientMeetingId` kể cả đồng thời hoặc mất response trả cùng meeting/slug/PIN khi share vẫn live; không kích hoạt lại share ended/thu hồi.
- Giới hạn đọc PIN gốc cho owner đã xác thực; không đưa PIN/token vào log, URL hoặc metadata công khai. Giữ PIN gốc cả sau khi share kết thúc/thu hồi; xác định bảo vệ DB/backup và thời hạn lưu/xóa tối đa trước rollout. Không triển khai đổi PIN.
- Migration additive; theo quyết định đã duyệt khi chưa có người dùng, cập nhật web/realtime/extension đồng bộ sang HTTP/auth mới, không hỗ trợ publisher token cũ. WebSocket vẫn nhận wire 1/2 theo `MIN_SUPPORTED_PROTOCOL`. Share cũ chỉ có hash phải được owner cung cấp `legacyPin` đúng trước khi lưu PIN gốc; không đổi PIN/nới quyền. Không sửa migration đã áp dụng.
- Xử lý endpoint web hiện có thể ghi đè `pinHash`: bảo đảm PIN gốc và hash nhất quán, không âm thầm đổi PIN; thiết kế tương thích và kế hoạch rollout/rollback trước khi thay đổi hành vi.
- Chỉ gửi segment phát sinh sau khi server chấp nhận chia sẻ; không đồng bộ ngược transcript đã có trước đó trong phiên.
- Lỗi tạo share/kết nối được hiển thị rõ và có thể thử lại mà không tạo meeting/share trùng.

**Test bắt buộc:** chưa đăng nhập, thiếu từng entitlement, token hết hạn/thu hồi và kết nối đang mở, cross-owner, share không live, server lỗi, PIN server tạo và trả lại nhất quán khi retry/đồng thời, PIN sai và không rò qua log/metadata, khôi phục PIN cũ đúng/sai và chỉ owner, không đổi PIN/không lệch hash qua các endpoint, tương thích client/share cũ, capture không tự publish, stop capture và không gửi content trước khi cấp quyền.

**Dự kiến chạm:** `apps/extension/src/sidepanel/`, `apps/extension/src/background/`, `apps/extension/src/background/publisher.ts`, `apps/web/src/app/api/meetings/`, `apps/realtime/src/`, `packages/protocol/src/` và tests.

**Quay lại:** tắt nút/endpoint share mới; capture local tiếp tục hoạt động và không tự bật lại publisher.

## PR 11 — PIN viewer chỉ truy cập khi live

**Phụ thuộc:** PR 10 và viewer/share API hiện có.

**Mục tiêu:** bảo đảm link + PIN chỉ cho người xem không đăng nhập truy cập cuộc họp đang live; phát nội dung mới qua SSE; kết thúc phiên thì thu hồi quyền xem công khai. Chủ cuộc họp vẫn xem lịch sử riêng trong `/app/meetings` theo retention.

**Chấp nhận được khi:**

- Viewer vẫn không yêu cầu đăng nhập, nhưng luôn yêu cầu PIN 6–12 chữ số hợp lệ của đúng cuộc họp.
- Sau khi PIN hợp lệ, server cấp quyền xem ngắn hạn, chỉ đọc, giới hạn theo meeting; PIN/access token không nằm trong URL hoặc log.
- Tối đa một instance/một process realtime, kể cả khi rollout. Sau DB commit, realtime phát event qua SSE tới registry subscriber theo meeting trong bộ nhớ; không bổ sung Redis Pub/Sub, broker, worker hoặc service khác cho luồng này.
- Viewer nhận snapshot nhất quán cùng mốc sequence rồi event mới qua SSE; đăng ký subscriber trước snapshot và loại trùng theo sequence để không mất event ở ranh giới. SSE reconnect dùng `Last-Event-ID` để replay event chưa quá 24 giờ từ PostgreSQL; nếu event hết hạn hoặc không còn, gửi snapshot mới.
- Khi event không phát được hoặc luồng mất tính liên tục, ngắt SSE để client reconnect và đồng bộ lại; giới hạn bộ nhớ/đệm của subscriber chậm. Extension/viewer tự reconnect sau service restart và hiển thị trạng thái kết nối.
- Kiểm tra trạng thái/phiên/quyền từ DB định kỳ và trước khi phát nội dung để phát hiện meeting/share bị kết thúc hoặc thu hồi bởi API web, kể cả khi không có event mới; chốt khoảng thu hồi tối đa trước rollout. Lỗi kiểm tra phải ngừng cấp nội dung.
- Server từ chối trước khi trả metadata/content nếu PIN sai, share không hợp lệ, entitlement không còn hợp lệ hoặc meeting đã ended; không dựa vào trạng thái UI phía client.
- Viewer đang mở bị ngắt hoặc không nhận thêm nội dung khi meeting kết thúc; reload/reconnect sau khi ended cũng bị từ chối, kể cả share cũ có cờ cho phép xem transcript sau họp.
- Trang chi tiết riêng của owner tiếp tục tuân theo permission và `history.retention_days`; thay đổi này chỉ giới hạn public viewer.

**Test bắt buộc:** PIN đúng/sai, meeting live/ended, entitlement thu hồi, link/PIN bị từ chối sau khi kết thúc, nhiều viewer nhận event trên một process không reload, snapshot/stream race không mất hoặc trùng event, lỗi phát event và subscriber chậm, restart/reconnect/replay hoặc snapshot fallback, viewer đang mở khi stop, không rò content qua lỗi/metadata/API, retention của owner không đổi.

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
- PR 9 → PR 10 → PR 11 theo thứ tự; PR 10 phụ thuộc publisher/persistence, PR 11 thêm SSE live và chỉ giới hạn quyền public viewer, không thay đổi lịch sử owner.
