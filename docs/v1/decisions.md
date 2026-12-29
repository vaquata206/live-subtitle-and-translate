# Quyết định triển khai V1

Tài liệu này ghi các quyết định rollout và các đề xuất đang chờ duyệt trước khi triển khai.

## Rollout `users.role_id`

**Đã chốt:** Migration role thêm `users.role_id` nullable để tương thích với app cũ. Trong thời gian chuyển đổi, `users.role` enum vẫn được giữ và tiếp tục ghi; không xóa cột hoặc enum cho đến một task contract riêng được duyệt.

PR 3 trong `tasks.md` phải dual-write `users.role` và `users.role_id` cho cả tạo user mới lẫn đổi role user hiện có. Mọi PR bật đọc `role_id` phụ thuộc PR 3. Resolver tiếp tục đọc `users.role` cho đến khi PR 3 được triển khai đầy đủ, các instance cũ đã ngừng ghi, backfill cuối đã chạy và hai kiểm tra sau đều trả về 0 dòng:

```sql
SELECT id
FROM users
WHERE role_id IS NULL;
```

```sql
SELECT u.id, u.role AS legacy_role, r.key AS role_key
FROM users AS u
JOIN roles AS r ON r.id = u.role_id
WHERE (u.role::text = 'admin' AND r.key <> 'admin')
   OR (u.role::text = 'user' AND r.key = 'admin');
```

Chỉ sau khi qua cổng này operator mới bật cờ cấu hình đọc `role_id`. Cờ phải cho phép tắt ngay để quay lại đọc enum cũ. Không ngừng dual-write và không xóa `users.role`/enum trước task contract riêng.

**Đã chốt trong PR 3:** PostgreSQL enum cũ chỉ biểu diễn `user` và `admin`. Khi dual-write, role tùy chỉnh được chiếu thành enum `user`; role hệ thống `admin` luôn phải khớp `admin`. SQL gate trên cho phép projection này nhưng bắt lỗi admin mismatch. Resolver chỉ đọc `role_id` khi `AUTH_ROLE_ID_READ_ENABLED=true`; trước khi bật, operator phải xác nhận cả hai query đều trả về 0 dòng. Khi cờ bật, user không có `role_id` bị từ chối mặc định. Dual-write tiếp tục kể cả sau khi bật cờ.

## Nguồn sự thật cho permission key — đã chốt

Catalog permission typed, có phiên bản trong code là nguồn sự thật; migration/seed phản chiếu các key này vào DB. Bảng liên kết role-permission chỉ tham chiếu key đã được catalog xác nhận. Test đối chiếu seed và permission của role `user/admin` với ma trận trong `permissions.md`. PR 1b đặt catalog trong `packages/db/src/permissions.ts`, export qua `@lst/db/permissions`; thay đổi catalog về sau cần tăng version và thêm migration/seed tương ứng.

- Ưu điểm: compile-time typing và review thay đổi key cùng code; key lạ không thể được coi là hợp lệ chỉ vì có trong DB; test có thể phát hiện seed lệch ma trận.
- Nhược điểm: thêm/sửa key cần phát hành code và seed tương ứng; phải quản lý phiên bản catalog để các instance chạy lệch phiên bản không diễn giải sai dữ liệu.

Phương án DB làm catalog có thẩm quyền không được chọn vì tăng rủi ro drift giữa schema/seed/code, cần kiểm tra nghiêm ngặt key lạ ở mọi điểm đọc và khó đảm bảo type safety.

## Đăng nhập và chia sẻ từ extension — đã chốt nghiệp vụ

Các API yêu cầu đăng nhập dùng middleware bọc route: `withWebAuth` xác thực cookie phiên web và
`withExtensionAuth` xác thực Bearer token của extension. Middleware truyền actor đã xác thực trực tiếp
vào handler; handler vẫn kiểm tra permission, entitlement và owner. API công khai, OAuth callback và
đăng xuất giữ hợp đồng riêng; các trang/server action vẫn tự áp dụng guard phù hợp.

- Tài khoản Google mới được gán subscription Free khi tạo user, trong cùng giao dịch; nếu Free chưa được cấu hình hoặc đã lưu trữ thì không tạo tài khoản. Với user hiện có, chỉ backfill Free nếu chưa từng có subscription; giữ nguyên cả subscription đang hoạt động lẫn lịch sử cũ.
- Đăng nhập extension dùng Google OAuth với cùng tài khoản web; đăng nhập không bắt buộc cho các tính năng cục bộ.
- Đăng nhập độc lập với quyền chia sẻ; extension hiển thị thông tin người dùng, gói đang sử dụng và đăng xuất. Extension dùng cùng token phiên để gọi API web và xác thực publisher WebSocket; token tự nó không thay thế kiểm tra quyền chia sẻ phía server.
- URL web của dự án được cấu hình lúc build extension bằng `VITE_WEB_APP_URL`; người dùng không nhập thủ công địa chỉ realtime hoặc token.
- Chỉ publish khi người dùng bấm **Chia sẻ cuộc họp**. Server kiểm tra `publish.live` và `share.pin_link`; từ chối không làm dừng phiên cục bộ.
- Khi chia sẻ được chấp nhận, server tạo PIN ngẫu nhiên 6–12 chữ số, lưu PIN gốc và hash trong DB rồi trả PIN và link viewer cho extension hiển thị. Viewer không cần đăng nhập, nhưng PIN là bắt buộc.
- Chỉ gửi transcript phát sinh sau khi server chấp nhận chia sẻ; không đồng bộ ngược nội dung phát sinh trước đó trong phiên.
- Viewer công khai chỉ truy cập khi meeting live; khi meeting ended thì chặn link/PIN. Lịch sử trong trang riêng của chủ cuộc họp vẫn theo `history.retention_days`.

### Chi tiết token và PIN

- Token dùng chung là token phiên extension, không phải cookie phiên web hay Google credential. Web và realtime phải kiểm tra token còn hạn, chưa bị thu hồi và thuộc user hợp lệ. Không truyền token trong URL/log; dùng HTTPS/WSS.
- Share API kiểm tra `publish.live`, `share.pin_link` và quota trước khi tạo share. WebSocket chỉ nhận meeting live thuộc user và có share đang bật; kiểm tra cả hai entitlement khi handshake/resume. Protocol 1–2 kiểm tra lại phiên và entitlement trên kết nối đang mở; protocol 3 trở lên chỉ kiểm tra khi kết nối lại. Trạng thái meeting/share và revision vẫn được kiểm tra trên kết nối publisher.
- PIN được server tạo bằng CSPRNG không modulo bias, ví dụ Node.js `crypto.randomInt`, giữ số 0 ở đầu. PIN xác thực theo cặp slug và meeting, không cần duy nhất toàn hệ thống; slug phải unique. Server lưu cả PIN gốc và hash có salt; kiểm tra PIN viewer qua hash. Không log, gửi PIN trong URL, hoặc trả PIN qua metadata/API cho người không phải owner.
- Theo yêu cầu, PIN gốc được lưu có thể đọc trong DB để owner lấy lại; không tự xóa PIN chỉ vì meeting kết thúc hoặc share bị thu hồi. Việc này làm lộ PIN nếu DB/backup bị đọc trái phép; hash không giảm rủi ro đó. PIN gốc áp dụng cùng bảo vệ DB/backup và quy trình least privilege đang dùng cho dữ liệu ứng dụng thông thường; chỉ trả PIN cho owner đã xác thực qua HTTPS.

### Chính sách PIN và backup PR 10 — đã chốt

- PIN gốc không có thời hạn lưu/xóa riêng và không tự xóa sau khi meeting ended/revoked.
- Không yêu cầu quy trình xóa hoặc rotate PIN riêng trong backup.
- Không tạo quyền đọc backup riêng cho PIN; quyền truy cập tuân theo quy trình least privilege hiện có
  cho CSDL và backup thông thường.
- Không thêm yêu cầu mã hóa hoặc secret isolation riêng cho PIN; bảo vệ theo chính sách dữ liệu
  thường của hệ thống.
- Backup chính dùng `pg_dump --format=custom`.
- Backup giữ tối đa 7 ngày; sau thời hạn operator xóa theo quy trình backup thông thường.
- Technical owner chịu trách nhiệm chạy và xác minh restore trên database cô lập.
- Tạo meeting/share và PIN theo `ownerId + clientMeetingId` trong transaction: retry song song hoặc sau mất response trả cùng meeting/slug/PIN khi share còn live, không âm thầm đổi PIN. Share đã kết thúc hoặc bị thu hồi phải bị từ chối, không kích hoạt lại bằng retry.
- Không triển khai tính năng đổi PIN. Theo yêu cầu mới, bỏ luồng nhập/khôi phục PIN cũ khỏi extension, web và API tạo share. Share chỉ có hash nhưng thiếu PIN gốc trả `409 share_conflict`, không ghi đè hash hoặc tự tạo PIN thay thế; owner cần bắt đầu cuộc họp mới để chia sẻ. Việc lưu PIN gốc không đồng nghĩa cho phép viewer truy cập sau khi meeting kết thúc.
- Đây là thay đổi auth, protocol và schema: áp dụng quyết định thay đồng bộ HTTP/auth khi chưa có người dùng ở mục dưới; giữ phiên bản WebSocket theo `MIN_SUPPORTED_PROTOCOL`. Không cho đường chuyển tiếp bỏ qua owner, entitlement, trạng thái share hoặc làm lộ PIN.

### Hợp đồng PR 10 — thay thế đồng bộ khi còn phát triển

**Đã được duyệt:** dự án chưa có người dùng, nên web, realtime và extension chuyển cùng lúc sang
hợp đồng mới; không giữ API chọn PIN hoặc publisher token cũ. WebSocket vẫn nhận hai phiên bản
wire `MIN_SUPPORTED_PROTOCOL=1` và `PROTOCOL_VERSION=2`; điều này không có nghĩa HTTP client cũ
hay publisher token cũ còn dùng được. Đăng nhập extension không tự tạo share hoặc mở publisher.
Endpoint cũ `POST /api/auth/extension-token` trả `410 extension_sign_in_required` cho web session
đã xác thực; không còn issuer ghi token publisher riêng. Bảng legacy được giữ để migration additive.

### Dừng/tiếp tục chia sẻ và bố cục extension — đã có code, chờ nghiệm thu

Kế hoạch thực hiện ở PR 10a/10b và phần bổ sung PR 11 trong [tasks.md](./tasks.md).
Các quy tắc dưới đây mô tả nghiệp vụ đích và giới hạn của luồng hiện tại; việc có code không đồng nghĩa đã nghiệm thu.

- **Dừng chia sẻ** là pause: capture local vẫn chạy, meeting vẫn live. **Tiếp tục chia sẻ** dùng lại cùng meeting, link và PIN; không tăng số meeting. Pause vẫn chiếm một slot meeting live theo quota hiện tại, không đổi định nghĩa thống kê/entitlement.
- Trạng thái publish active/paused phải tách khỏi meeting live/ended và share enabled/revoked; có revision/epoch chống request hoặc event cũ ghi sau pause/resume. Create/retry không tự resume. Chỉ owner chủ động tiếp tục và phải được kiểm tra quyền lại; ended/revoked/expired không thể bật lại.
- Hai lệnh HTTP pause/resume mới bắt buộc `revision` nguyên dương lấy từ trạng thái server; thiếu hoặc sai kiểu trả `400`, revision cũ trả `409 stale_revision` và không đổi trạng thái. Extension thiếu revision phải đọc lại trạng thái trước khi gửi, không tự đoán. Hợp đồng WebSocket phiên bản 1/2 không đổi.
- `POST /api/extension/share/pause` và `/resume` nhận `action`, `clientMeetingId`, `revision`; thành công trả `status` và revision hiện tại. Lặp lệnh ở revision hiện tại là no-op; retry với revision cũ nhận `409` và cần đọc lại `GET /api/extension/share?clientMeetingId=...`, kể cả khi response trước bị mất. GET trả trạng thái meeting/share, revision, slug và PIN cho owner trong cùng snapshot, không cache; share bị thu hồi/hết hạn trả `409`. Pause không yêu cầu entitlement, resume kiểm tra cả hai quyền; lỗi DB trả `500`, không xác nhận thành công.
- Mỗi lần resume mở mốc chia sẻ mới; không gửi bù transcript, bản dịch hoặc nội dung cục bộ của khoảng paused. Server ngăn commit nội dung từ publisher/revision cũ sau khi đã xác nhận pause, không chỉ ẩn nút ở extension. Với viewer protocol 3 trở lên, event đã được chấp nhận để phát sớm trước pause có thể vẫn đang được gửi sau đó.
- Khi paused và PIN/quyền còn hợp lệ, viewer được xem snapshot đã chia sẻ trước đó (kể cả mở/reload link), nhưng không nhận nội dung phát sinh trong khoảng paused. Event đã được nhận để phát sớm trước pause có thể vẫn đang đến viewer protocol 3 trở lên. Khi resume, viewer nhận tiếp tự động; không reload hoặc nhập lại PIN nếu quyền xem ngắn hạn còn hợp lệ.
- Viewer có thông báo và dòng log theo thời gian cho dừng/đóng chia sẻ, tiếp tục và kết thúc thật. Pause hiển thị **Chia sẻ đã tạm dừng/đóng**, không ghi **Cuộc họp đã kết thúc**; ended chỉ dùng khi kết thúc meeting thật. SSE cần nhận lifecycle event cả khi paused; dòng log không được trùng sau reconnect/replay.
- Stop capture, đóng tab capture và logout giữ nghĩa kết thúc meeting hiện tại, không bị đổi thành pause. Không dùng lại endpoint stop kết thúc meeting cho nút pause nếu làm thay đổi hợp đồng cũ. Mất mạng/đóng socket không tự đồng nghĩa với pause thành công; phải hiển thị lỗi khi chưa xác nhận server.
- Extension đang share ẩn nút **Chia sẻ cuộc họp**, thay bằng **Dừng chia sẻ**. Sau pause đã xác nhận hiện **Tiếp tục chia sẻ**; trạng thái khôi phục đúng khi mở lại panel, không tự tạo share/publish.
- Bố cục luôn xếp **QR → URL → PIN**. URL được xuống dòng, không bị cắt/ellipsis hoặc cuộn ngang mới đọc hết khi panel hẹp; vẫn sao chép được đúng URL. Test width 280/320/360/600 px, URL dài, PIN 12 chữ số và keyboard/axe.

### Luồng hiện tại của `POST /api/extension/share`

Mã nguồn: [route handler](../../apps/web/src/app/api/extension/share/route.ts),
[middleware xác thực](../../apps/web/src/lib/auth/api-middleware.ts),
[schema request/response](../../packages/protocol/src/auth.ts).
Hai endpoint dùng chung [xử lý PIN](../../apps/web/src/lib/shares/create-share.ts).

1. **Xác thực:** `withExtensionAuth` đọc header Bearer, kiểm tra định dạng rồi gọi
   `getExtensionSession`. Hàm này đối chiếu hash token trong DB, thời hạn, trạng thái consumed/revoked
   và thiết bị chưa bị thu hồi. Không hợp lệ trả `401`; handler chỉ nhận actor đã xác thực.
   Cookie phiên web không thay thế Bearer ở endpoint này.
2. **Kiểm tra quyền và đầu vào:** sau xác thực, `withExtensionAuth` kiểm tra cả `publish.live`
   và `share.pin_link`, rồi validate body bằng `ExtensionShareRequestSchema`. Body gồm
   `clientMeetingId`, `title`, `sourceLanguage`, `startedAt`; không nhận PIN từ client.
   `startedAt` là thời gian epoch mili giây. Thiếu quyền trả `403` trước khi đọc body; khi đủ
   quyền, body sai trả `400 invalid_input`. Resume dùng cùng thứ tự, còn pause/stop không kiểm tra
   entitlement. Body và danh sách feature là các tùy chọn độc lập của middleware.
3. **Transaction và retry:** khóa hàng user bằng `FOR UPDATE`, rồi tìm meeting theo
   `ownerId + clientMeetingId` với khóa meeting. Cả hai endpoint cùng khóa owner trước meeting,
   kể cả khi dùng client meeting ID khác nhau, để kiểm tra quota trước khi tạo meeting.
   Meeting live được dùng lại; meeting ended trả `409 meeting_ended`.
   Quota `meetings.live_concurrent` chỉ được cộng thêm khi cần tạo meeting mới.
   Lỗi ném trong transaction làm rollback các thay đổi của request.
4. **Share đã tồn tại:** khóa share; share bị tắt, hết hạn, thiếu hash hoặc thiếu PIN gốc trả `409 share_conflict`.
   Nếu có `pinPlain`, xác minh nó khớp hash trước khi dùng lại.
   Không khôi phục PIN từ input client; nhánh này không ghi thêm PIN gốc, đổi hash, slug,
   hạn/quyền download hoặc bật lại share bị tắt.
5. **Share mới:** server sinh PIN 6 chữ số bằng
   `randomInt`, giữ số 0 ở đầu.
   Lưu slug ngẫu nhiên, hash có salt và PIN gốc trong cùng transaction với meeting,
   đặt `enabled=true`, `allowTranscriptAfter=false`.
6. **Response:** chính xác `{ meetingId, slug, pin }`, không trả hoặc cấp token.
   Extension dùng trực tiếp token phiên đang giữ để gửi `hello` đến realtime sau response thành công.
   Response có `Cache-Control: no-store`; không ghi token/PIN vào log.
7. **Lỗi:** thiếu quyền hoặc vượt quota trả `403 forbidden` kèm feature liên quan.
   Xung đột nghiệp vụ nêu trên trả `409`. Lỗi transaction ngoài danh sách trả `500 request_failed`,
   chỉ log thông báo cố định, không log SQL/exception có thể chứa bound values.

`PUT /api/meetings/{id}/share` xác thực cookie bằng `withWebAuth`, chỉ cho owner và meeting live,
yêu cầu cả hai entitlement, dùng cùng khóa/logic PIN và cùng response. Body `{}` tạo/lấy lại PIN;
`expiresAt` và `allowDownload` chỉ áp dụng khi tạo mới; `allowTranscriptAfter` chỉ nhận `false`.
Cả hai endpoint dùng schema strict, từ chối trường `pin` hoặc `legacyPin` với `400 invalid_input`.
Không có ô nhập PIN cũ hay thao tác khôi phục/đổi PIN; ô nhập PIN của viewer vẫn giữ nguyên.

**Consent và lỗi ở extension:** chỉ nút chia sẻ mới gọi API và mở publisher; hello không gửi transcript.
Sau welcome, extension chỉ nhận segment có thời điểm bắt đầu sau mốc chia sẻ; utterance cũ finalize muộn
và bản dịch của segment chưa chia sẻ đều không được gửi. Lỗi API, WebSocket, ACK hoặc đóng kết nối
được hiển thị; capture local tiếp tục. Owner bấm chia sẻ lại để lấy cùng PIN và kết nối lại từ sequence
đã commit; event đang chờ trong outbox được xử lý theo revision, không tự backfill nội dung local khác.
Stop/logout đóng publisher. Nếu có outbox, extension gửi các event chờ rồi gửi `meeting.end`;
khi không xác nhận được thì giữ outbox, cảnh báo và cho thử lại, không ép kết thúc bằng API stop.
Nếu không có outbox, extension dùng API stop, chẳng hạn khi share đang paused.

Pause/resume và tạo share không chạy chồng nhau; stop/logout chờ thao tác đang chạy rồi kết thúc meeting,
không chuyển stop thành pause. Mất socket chỉ báo mất kết nối, không tự đặt trạng thái paused.
Các request tạo/điều khiển/đọc/kết thúc share có timeout 15 giây; response không chắc chắn được đối chiếu
với trạng thái server và revision mới được lưu cả khi chưa đạt trạng thái mong muốn. Resume chỉ báo thành
công sau khi server xác nhận active và publisher kết nối; các tác vụ local bắt đầu trước lần pause/resume
không được phát muộn qua kết nối mới.

Nếu request tạo share mất response, stop trả thành công chưa đủ chứng minh meeting đã kết thúc: request tạo
có thể commit muộn. Extension giữ dấu cần cleanup và cảnh báo cho đến khi đọc được meeting đã ended;
thao tác stop có thể được thử lại. Dấu này nằm trong `chrome.storage.session`, không đảm bảo tồn tại
sau khi trình duyệt khởi động lại. Không log token, PIN, nội dung hoặc lỗi DB chi tiết.

### Runbook PR 10 và cổng rollout

**ROLLOUT READY:** chính sách PIN/backup đã chốt; PostgreSQL integration, web integration,
Playwright/a11y, unit/build và pg_dump/pg_restore đã vượt nghiệm thu trên nhánh Neon test.
Chưa áp migration hoặc triển khai production; không tự xóa PIN khi ended/revoked.

1. Technical owner quản lý backup và restore theo chính sách dữ liệu thường. PIN gốc không có
   thời hạn/xóa riêng; backup giữ tối đa 7 ngày. Không tạo quy trình PIN riêng hoặc xóa PIN trong
   bản backup. Không xuất PIN/nội dung/token vào log, issue hoặc fixture.
2. Sao lưu bằng `pg_dump --format=custom --file=<protected-backup-file> <database>` qua cơ chế
   cấp credential an toàn; không đưa secret vào command history. Xác minh restore vào DB cô lập.
3. Với PostgreSQL local riêng cho test, đặt `DB_TEST_ADMIN_URL` trỏ localhost/loopback, tên DB
   bắt đầu bằng `test`. Hoặc dùng Neon branch test: đặt `DB_TEST_PROVIDER=neon`,
   `NEON_TEST_DATABASE_URL` tới direct endpoint của nhánh test, `NEON_TEST_BRANCH_ID` và
   `NEON_PRODUCTION_BRANCH_ID`. Guard Neon chỉ cho phép nhánh test được khai báo rõ ràng, không
   chấp nhận endpoint `-pooler` hoặc trùng production; không dùng dữ liệu production. Chạy
   `corepack pnpm --filter @lst/db test:integration` và `corepack pnpm --filter @lst/web test:integration`.
   Harness tạo/xóa database local ngẫu nhiên hoặc reset schema `public` trong nhánh Neon test.
   Test gồm nâng cấp 0007→0008 bảo toàn hash/slug/revocation, concurrent create/retry/quota,
   writer web+extension và từ chối share hash-only/cross-owner mà không ghi đè dữ liệu.
4. Sau phê duyệt, áp migration đã sinh bằng `corepack pnpm --filter @lst/db db:migrate`.
   Migration 0008 chỉ thêm `pin_plain` nullable; không backfill từ hash, không sửa migration đã áp dụng.
5. Dừng publisher cũ; triển khai web, realtime và bản extension mới cùng đợt; chỉ một process realtime.
   Phiên publisher token cũ phải đăng nhập lại. Kiểm tra owner/entitlement, retry, thu hồi idle/event,
   stop/logout và capture local. Không truyền token/PIN trên URL; bắt buộc HTTPS/WSS.
6. Rollback: ngừng endpoint share/publisher trước khi quay code cũ để tránh writer cũ xoay hash,
   giữ migration/cột/dữ liệu mới, không chạy down migration xóa PIN. Capture local vẫn hoạt động.
   Chỉ restore backup sau xác minh cô lập và đánh giá dữ liệu phát sinh sau backup.

Integration/a11y cần PostgreSQL local; nếu môi trường thiếu Docker/PostgreSQL thì phải ghi rõ
chưa chạy, không đánh dấu đã nghiệm thu concurrency/migration hoặc cho phép rollout.

### Kết quả kiểm chứng ban đầu PR 10 (trước lần áp migration và bỏ luồng khôi phục PIN cũ)

- `corepack pnpm turbo run lint typecheck test`: thành công, 25 tasks; 227 unit tests
  (web 77, extension 39, realtime 43, protocol 16, core 43, entitlements 7, worker 2).
- Build web, extension và realtime thành công. Một lần Turbo build cảnh báo link standalone
  quá dài trên Windows; lần `corepack pnpm --filter @lst/web build` cuối thành công.
  Chưa kiểm tra image/container hoặc triển khai.
- Đã bổ sung test PostgreSQL thật cho concurrency, quota, rollback, recovery và migration;
  hai lệnh `test:integration` dừng ở guard do chưa có `DB_TEST_ADMIN_URL`.
  Máy không có PostgreSQL chạy và Docker daemon chưa hoạt động; không dùng DB từ xa thay thế.
- Browser/axe cho chia sẻ đã được cập nhật theo PIN server, retry bất biến và chặn ended,
  nhưng lệnh `test:e2e:app --grep 'immutable server PINs'` cũng dừng ở cùng guard trước test.
  Chưa có kết quả browser/a11y để nghiệm thu.
- Chưa áp migration lên DB thật, chưa deploy; cổng chính sách PIN/backup vẫn **BLOCKED**.

### Kiểm chứng khi bỏ luồng khôi phục PIN cũ

- Đã xóa input và xử lý khôi phục khỏi extension/web/API; PIN viewer không thay đổi.
- Lint, typecheck và 225 unit tests thành công; build web và extension thành công.
- Chưa chạy PostgreSQL integration/browser tests vì chưa cấu hình `DB_TEST_ADMIN_URL`.
- Thay đổi này không cần migration và không sửa/xóa dữ liệu PIN đang lưu.

## Kiến trúc realtime và xem lại cuộc họp — đã chốt

- Giữ `apps/realtime` là service Node.js/Fastify độc lập với Next.js web, nhưng giai đoạn này chạy tối đa **một instance/một process** realtime, kể cả khi rollout. Không dùng autoscaling hoặc chạy instance cũ/mới đồng thời. Web xử lý đăng nhập, API quản lý cuộc họp/share, xác thực PIN và quyền đọc; realtime xử lý kết nối dài hạn từ publisher và SSE viewer. Hai service dùng chung PostgreSQL và `@lst/protocol`.
- Extension gửi event có version qua WebSocket `/v1/publish`. Realtime ghi nội dung, event phục vụ replay và sequence theo meeting trong cùng transaction PostgreSQL; ACK chỉ sau commit. Viewer protocol 3 trở lên có thể nhận nội dung trước commit; viewer protocol 1–2 nhận nội dung sau commit. Event phát sớm có thể mất và không dùng làm cursor bền vững. Retry/resume dùng sequence để tránh ghi trùng.
- SSE là phương thức phát nội dung live tới viewer. Không bổ sung Redis Pub/Sub, message broker hay service mới cho luồng realtime. Registry trong bộ nhớ chỉ chứa kết nối đang hoạt động, không phải nguồn dữ liệu chuẩn; viewer reconnect gửi `Last-Event-ID` sequence số cuối cùng đã commit. Snapshot watermark là ranh giới có thẩm quyền; server phát snapshot nhất quán rồi replay sau watermark, còn ID `lifecycle:<revision>` và preview không được dùng làm content cursor. Nếu replay hết hạn/không khả dụng, snapshot mới bao phủ toàn bộ nội dung đã commit.
- Event phục vụ replay có thời hạn **24 giờ tính từ khi event được ghi**; event hết hạn không được replay và phải được dọn khỏi DB. Cơ chế dọn và chính sách backup phải được thiết kế trong giới hạn một process realtime, không thêm service. Event replay có thể chứa nội dung cuộc họp, không phải usage event; bảo vệ như nội dung và không log payload. Snapshot fallback và lịch sử owner vẫn tuân thủ các quyền, retention tương ứng.
- Issue #14 triển khai cleanup trong process realtime hiện có: chạy một lượt lúc startup, sau đó mỗi 60 giây; mỗi lượt xóa tối đa 500 dòng `viewer_events` đã hết hạn. Các lượt không chạy chồng nhau; lỗi chỉ ghi error code an toàn và được thử lại ở chu kỳ kế tiếp. Replay tiếp tục loại event hết hạn trong khi cleanup xử lý backlog. Cleanup không xóa nội dung meeting, publisher event identity hoặc lifecycle event; cascade khi xóa meeting giữ nguyên. Index riêng trên `expires_at` phục vụ quét cleanup toàn cục; index `(meeting_id, expires_at)` hiện có tiếp tục phục vụ replay theo meeting.
- Đăng ký subscriber trước khi đọc snapshot. Một transaction `REPEATABLE READ` đọc `meetings.last_seq` (watermark), meeting/share, segments, translations, speakers và summary/minutes trong cùng snapshot PostgreSQL. Snapshot luôn được gửi trước replay; replay bắt đầu sau watermark, event queued/replayed có sequence không lớn hơn watermark hoặc đã replay thì bị loại trùng. Snapshot mới bao phủ nội dung đã commit khi cursor cũ/replay hết hạn hoặc không khả dụng. Client chỉ gửi/cập nhật cursor từ watermark hoặc SSE ID sequence số; preview protocol 3+ không có SSE ID, không cập nhật watermark và vẫn có thể mất. ID lifecycle dùng revision riêng, không dùng làm content cursor.
- Nếu phát event thất bại hoặc không đảm bảo tính liên tục, đóng SSE để viewer reconnect và đồng bộ lại từ PostgreSQL; không âm thầm bỏ sót event. Lỗi đồng bộ chỉ ghi mã lỗi an toàn và gửi lỗi SSE trước khi đóng. Hàng đợi giới hạn 64 event và socket đệm tối đa 256 KiB; subscriber vượt ngưỡng bị đóng để reconnect thay vì tiếp tục giữ dữ liệu trong bộ nhớ.
- API web có thể kết thúc meeting hoặc thu hồi share trực tiếp trong DB mà không qua process realtime. Publisher kiểm tra trạng thái meeting/share và revision định kỳ và trước event. Protocol 1–2 kiểm tra liên tục phiên, entitlement và grant viewer; protocol 3 trở lên chỉ kiểm tra các quyền này khi kết nối. Vì vậy việc thu hồi phiên, entitlement hoặc grant không ngắt ngay kết nối protocol 3 trở lên; thay đổi chỉ áp dụng khi kết nối lại. Lỗi kiểm tra đang được thực hiện phải fail closed.
- Một instance là điểm lỗi đơn: restart/deploy làm gián đoạn mọi kết nối live, không đảm bảo high availability. Extension và viewer phải tự reconnect, hiển thị trạng thái mất kết nối, replay event đã lưu; event tạm không bền có thể mất. Viewer giữ cursor bền vững qua reconnect/service restart và dừng retry khi server từ chối grant hết hạn/thu hồi; không log grant hoặc content. Việc mở rộng nhiều instance/broker là quyết định riêng về sau.
- PIN chỉ dùng để mở quyền xem qua API web. API xác minh PIN rồi cấp quyền xem ngắn hạn, chỉ đọc, giới hạn theo meeting; không đặt PIN hay access token trong URL/log. Viewer công khai bị ngắt/từ chối khi meeting kết thúc. Nếu stop API cập nhật meeting trực tiếp trong PostgreSQL mà publisher không gửi `meeting.end`, realtime phát hiện trạng thái `ended` bằng polling viewer hiện có, chỉ gửi một terminal status sau khi xác thực quyền xem kết thúc rồi đóng SSE; nội dung viewer đã nhận được giữ nguyên.
- Chủ cuộc họp được xem lại nội dung đã lưu trong `/app/meetings` sau khi kết thúc, theo permission và `history.retention_days`. Chỉ dữ liệu phát sinh sau khi server chấp nhận chia sẻ mới có trên web; phiên không chia sẻ và transcript phát sinh trước thời điểm chia sẻ vẫn chỉ có ở extension.

**Khoảng cách với đích V1:** public viewer đã có SSE, snapshot và replay cơ bản; vẫn cần nghiệm thu đầy đủ
khả năng khôi phục, tải thực tế và vận hành. API `/app/meetings` đã có danh sách/chi tiết/nội dung
owner và áp dụng retention.

### Luồng realtime hiện tại và giới hạn

Mã nguồn: [WebSocket server](../../apps/realtime/src/server.ts) và
[database adapter](../../apps/realtime/src/persistence.ts).
SSE/fan-out/replay đã có; issue #11 hoàn tất ranh giới snapshot/replay, issue #12 nghiệm thu reconnect cursor phía viewer.

1. `/v1/publish` nhận JSON qua WebSocket, validate bằng protocol schema và kiểm tra phiên bản
   khi nhận `hello`. `authenticate` đối chiếu token phiên extension trong DB; `openSession`
   kiểm tra quyền, owner, meeting live và share enabled trước khi trả `welcome` cùng `lastSeq`.
   Không tạo meeting trong realtime; extension phải tạo share qua API web trước.
2. Token phiên device phải còn hạn, chưa consumed/revoked, thiết bị/user còn hợp lệ. Quyền dùng
   cùng cờ `AUTH_ROLE_ID_READ_ENABLED` như web, admin baseline và override chưa hết hạn;
   user/role không hợp lệ bị từ chối. Luôn yêu cầu cả `publish.live` và `share.pin_link`.
3. Event được xử lý tuần tự theo từng socket. Kiểm tra owner, meeting live và trạng thái/revision share
   trước event có sequence, kể cả duplicate, và định kỳ khi idle. Protocol 1–2 kiểm tra thêm phiên và
   entitlement; protocol 3 trở lên chỉ kiểm tra hai yếu tố này khi kết nối. DB lỗi/timeout trong
   các kiểm tra đang thực hiện thì fail closed.
   Trong transaction, khóa hàng meeting để tuần tự hóa các writer.
   Sequence đã ghi chỉ được ACK lại nếu nhận dạng event trùng; sequence bị hổng, trùng khác nội dung
   hoặc không có dữ liệu đối chiếu làm rollback và đóng socket. Sau đó client cần kết nối lại để lấy
   `lastSeq` chuẩn; event cũ trước migration không có dữ liệu đối chiếu và không được ACK mù.
   Nội dung, nhận dạng event và `lastSeq` commit cùng nhau, chỉ sau đó mới cập nhật sequence trong bộ nhớ
   và ACK. Từ protocol 4, tín hiệu interim cũ được bỏ qua, không lưu, ACK hoặc phát đến viewer.
   Segment đổi offset giây thành mili giây; translation, speaker và summary dùng upsert theo khóa tương ứng.
4. Denial hoặc lỗi kiểm tra trả lỗi fatal và đóng socket; event đã xếp hàng không được tiếp tục
   ghi sau khi kết nối bị deny. `meeting.end` được commit, ACK rồi đóng kết nối.
   Không log payload, token/PIN hoặc raw database error.

Pause/resume khóa meeting trước share, cập nhật revision và ghi lifecycle trong cùng transaction với
ID, thời gian DB và `afterSeq` là `lastSeq` dưới khóa. Cùng meeting, thứ tự hợp nhất là content theo
sequence, rồi các lifecycle có `afterSeq` bằng sequence đó theo revision, tiếp theo là content sequence
kế tiếp. Nhiều lifecycle có thể cùng `afterSeq`; không dùng timestamp làm khóa sắp xếp. Server dùng
thứ tự này và ID lifecycle để replay/loại trùng; viewer chỉ dùng content sequence số làm reconnect
cursor. Migration không tạo lifecycle giả cho trạng thái trước đó; viewer phải lấy trạng thái hiện tại
từ snapshot khi không có lịch sử lifecycle, không suy diễn lịch sử từ revision.

Nhận dạng event là digest của JSON đã chuẩn hóa thứ tự key, dùng để kiểm tra retry chứ không phải
event log replay. Digest có thể phản ánh nội dung nhạy cảm: bảo vệ như dữ liệu meeting, không log,
giữ theo vòng đời meeting và xóa theo cascade khi meeting bị xóa. Lifecycle cũng xóa theo meeting.
Chính sách replay 24 giờ ở trên áp dụng cho event log có payload.

Khoảng 5 giây là lịch kiểm tra idle, timeout kiểm tra/lưu là 5 giây; với protocol 1–2,
thu hồi idle có thể cần gần 10 giây cộng độ trễ scheduler, không phải cam kết thu hồi trong đúng
5 giây. Protocol 3 trở lên không kiểm tra lại phiên/entitlement trên kết nối đã mở, nhưng vẫn
poll trạng thái terminal của meeting để nhận stop API. Lỗi truy vấn trạng thái fail closed và đóng
SSE an toàn; không phát thêm content sau khi trạng thái kết thúc được nhận biết. Timeout không hủy được thao tác DB/commit đã
dispatch; transaction kiểm tra cancellation trước commit, nhưng vẫn cần kiểm chứng cạnh tranh
trên PostgreSQL thật. Không hỗ trợ publisher token một giờ cũ.

## Thời hạn xem nội dung cuộc họp — đã chốt trong PR 8

- Cuộc họp đang diễn ra cho phép đọc nội dung theo permission, kể cả khi `history.retention_days` là `0`.
- Cuộc họp đã kết thúc được đọc trong khoảng thời gian tính từ `ended_at`; khi đạt thời hạn thì chặn. `0` chặn ngay sau khi kết thúc; `-1` là không giới hạn.
- Nếu cuộc họp đã kết thúc nhưng không có `ended_at` hợp lệ, không trả nội dung. Metadata vẫn theo permission riêng.
- Viewer công khai cần PIN riêng, `publish.live` và `share.pin_link`, nhưng chỉ được đọc khi meeting live; viewer không được xem lại nội dung sau khi meeting ended. Admin bỏ qua retention trong trang riêng nhưng chỉ đọc nội dung meeting của chính mình.
- Các quy tắc này chỉ chặn quyền đọc, không xóa dữ liệu. Role tùy chỉnh không được bypass entitlement.

## Trạng thái tài khoản và thu hồi phiên — hợp đồng issue #3

Hợp đồng này là cơ sở cho các PR schema, API, authentication và test tiếp theo; đây không phải thay đổi runtime. Permission `user.manage` đã được duyệt cho tên hiển thị, khóa/mở khóa và xóa mềm. `users.read` vẫn là quyền đọc hồ sơ, `users.assign_role` vẫn là quyền đổi role. Không đổi email hoặc subscription trong phạm vi này.

### Trạng thái, chuyển trạng thái và lỗi

| Trạng thái hiện tại    | Thao tác                    | Kết quả                                                                                                                                                     |
| ---------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `active`               | Khóa                        | Chuyển sang `locked`; thu hồi phiên web và extension trong cùng transaction.                                                                                |
| `locked`               | Khóa                        | No-op thành công; không tạo lần thu hồi mới.                                                                                                                |
| `locked`               | Mở khóa                     | Chuyển sang `active`; chỉ cho phép đăng nhập mới, không khôi phục session đã thu hồi.                                                                       |
| `active`               | Mở khóa                     | No-op thành công.                                                                                                                                           |
| `active` hoặc `locked` | Xóa                         | Chuyển sang `deleted` (soft delete); giữ user, identity liên kết và dữ liệu cuộc họp, thu hồi phiên trong cùng transaction, ẩn khỏi danh sách thông thường. |
| `deleted`              | Bất kỳ mutation quản lý nào | Từ chối; V1 không có luồng khôi phục hoặc chuyển trạng thái khỏi `deleted`.                                                                                 |

`active` cho phép đăng nhập; `locked` và `deleted` không cho phép đăng nhập, cấp phiên hoặc xác thực phiên hiện có. Tài khoản `locked` còn hiện trong công cụ quản trị cho actor có quyền; `deleted` bị ẩn khỏi danh sách thông thường. Soft delete không xóa nội dung hoặc dữ liệu liên quan.

Các API quản trị yêu cầu actor đã xác thực và `user.manage`; việc đọc hồ sơ vẫn cần `users.read`. Từ chối thao tác khóa/xóa chính actor. Không khóa hoặc soft-delete system admin cuối cùng đang active. Bảo vệ admin cuối cùng dựa trên effective system role `admin` và số tài khoản active sau mutation; role tùy chỉnh có `roles.manage` không được tính thay thế system admin. Từ chối mutation trên tài khoản đã xóa, kể cả đổi tên hiển thị.

| Điều kiện                                                      | Phản hồi hợp đồng                                       |
| -------------------------------------------------------------- | ------------------------------------------------------- |
| Input sai                                                      | `400 invalid_input`                                     |
| Chưa xác thực / thiếu permission                               | `401 unauthorized` / `403 permission_denied`            |
| Tự khóa hoặc tự xóa                                            | `403 self_action_denied`                                |
| Không tìm thấy target                                          | `404 not_found`                                         |
| Mutation làm mất system admin active cuối cùng                 | `409 last_admin_required`                               |
| Mutation nhắm vào tài khoản `deleted`                          | `409 account_deleted`                                   |
| Đăng nhập hoặc xác thực phiên của tài khoản `locked`/`deleted` | `403 account_unavailable` (cùng lỗi cho hai trạng thái) |

Lặp lock trên `locked` và unlock trên `active` trả thành công no-op (`200`, `ok: true`, `changed: false`). Mutation thành công trả `changed: true`. Lặp soft-delete không phải no-op: tài khoản đã `deleted` trả `409 account_deleted`. Từ chối không để lại thay đổi trạng thái, session hoặc audit một phần.

### Role và thứ tự khóa đồng thời

Guard admin cuối cùng phải dùng cùng effective-role source với request đang chạy:

- Khi `AUTH_ROLE_ID_READ_ENABLED` tắt, đọc role từ `users.role`.
- Khi bật, resolve `roles.key` qua `users.role_id`; thiếu role ID hoặc mapping không hợp lệ là deny, không fallback sang enum. Duy trì dual-write và consistency gate hiện có để system admin vẫn chiếu đúng thành enum `admin`.

Các thao tác đổi role, khóa/xóa tài khoản và cấp/thu hồi session phải tuần tự hóa theo thứ tự khóa tương thích: thao tác cần bảo vệ admin cuối cùng khóa các hàng system-admin theo `users.id` tăng dần trước, rồi khóa hàng target user; xử lý session sau hàng user. Session issuance khóa hàng user trước khi kiểm tra trạng thái và tạo session. Session revocation cho thao tác account khóa hàng user trước rồi revoke theo thứ tự bảng ổn định: `web_sessions`, `device_tokens`, `device_refresh_tokens`, mỗi bảng theo khóa chính tăng dần. Không lấy khóa session trước rồi mới chờ khóa user.

Trong transaction mutation, đọc lại trạng thái và effective role sau khi đã có khóa; tính guard admin active từ dữ liệu đó, cập nhật trạng thái/role, thu hồi tất cả session web và extension, rồi ghi audit ID/action. Chỉ commit khi mọi bước thành công; bất kỳ lỗi nào cũng rollback cả state, revoke và audit. Session issuance thực hiện cùng kiểm tra trạng thái trong transaction nắm khóa user để không cấp token đua với lock/delete. Role assignment dùng cùng thứ tự khóa admin rồi target; hai chế độ đọc role không được làm đổi tập admin được bảo vệ hoặc thứ tự khóa.

### Google identity, session và publisher

- OAuth web và extension phải resolve cả Google account đã liên kết lẫn user theo email trước khi cấp phiên, sau đó kiểm tra trạng thái account. Identity liên kết với `locked`/`deleted` bị từ chối; giữ liên kết của soft-deleted user để callback không tạo user thay thế cho cùng identity/email. Không tiết lộ email hoặc phân biệt locked/deleted trong lỗi đăng nhập.
- Khi lock hoặc soft-delete, revoke mọi `web_sessions`, `device_tokens` và `device_refresh_tokens` của user trong transaction với state update. Web cookie hoặc extension bearer token cũ không còn xác thực được; lỗi kiểm tra trạng thái/phiên phải fail closed. Không log token hoặc thông tin đăng nhập.
- Unlock chỉ cho phép một lần đăng nhập mới tạo session mới. Không bỏ `revokedAt`, không tái sử dụng refresh token cũ và không tự đăng nhập lại.
- Publisher protocol 1–2 tiếp tục recheck session khi kết nối đang mở; khi account bị lock/delete, lần kiểm tra tiếp theo thất bại và socket bị đóng. Publisher protocol 3 trở lên không recheck session trên socket đã mở: revoke chỉ có hiệu lực với publisher khi reconnect. Không mô tả revoke là đóng tức thời mọi socket protocol 3+; các giới hạn protocol/version hiện có vẫn được giữ.

Enforcement runtime của issue #6 dùng cùng hợp đồng: Google callback resolve identity đã liên kết và user theo email trước khi cấp credential; không tạo user thay thế cho identity liên kết với account `locked`/`deleted`. Web/extension session issuance khóa hàng user và kiểm tra `active` trong transaction trước khi ghi session; session validation kiểm tra trạng thái `active` cùng expiry/revocation. Realtime kiểm tra trạng thái tại admission và khi recheck session theo mode protocol hiện hành. Đây là thực thi hợp đồng đã chốt, không thay đổi cách phân biệt lỗi đăng nhập hoặc semantics kết nối protocol 3+.

### Thứ tự triển khai và rollback

1. Sao lưu và áp migration additive; user cũ được backfill sang `active`, không xóa/đổi dữ liệu hiện có. Seed catalog/permission `user.manage` và cấp cho system admin; role tùy chỉnh không tự nhận quyền.
2. Triển khai đầy đủ enforcement ở web, Google callback, session issuance/revocation và realtime trước khi cho phép thao tác quản lý. Các instance cũ không kiểm tra trạng thái không được tiếp tục cấp phiên hoặc phục vụ auth.
3. Chạy kiểm thử state/error, last-admin concurrency trong cả hai role-read mode, Google linked identity, session web/extension và giới hạn publisher protocol; chỉ sau đó bật API/UI cho actor có `user.manage`.
4. Theo dõi lỗi xác thực/revoke và giữ protocol `MIN_SUPPORTED_PROTOCOL` tương thích như hợp đồng chung.

Rollback phải giữ schema additive, trạng thái `locked`/`deleted`, mapping permission và dấu revoke. Chỉ quay về phiên bản vẫn kiểm tra account state ở mọi đường đăng nhập, cấp phiên và auth; nếu không có bản tương thích, tắt các endpoint/luồng cấp phiên thay vì chạy code cũ không có guard. Không chạy down migration để xóa state, không tự mở khóa hoặc phục hồi session đã revoke. Khôi phục dữ liệu từ backup cần quy trình riêng có đối soát các thay đổi sau backup; không dùng rollback ứng dụng để xóa trạng thái chặn.
