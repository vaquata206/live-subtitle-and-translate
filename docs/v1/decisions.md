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
- Share API kiểm tra `publish.live`, `share.pin_link` và quota trước khi tạo share. WebSocket chỉ nhận meeting live thuộc user và có share đang bật; kiểm tra lại cả hai entitlement khi handshake/resume. Thu hồi/hết hạn phiên, thu hồi quyền hoặc kết thúc meeting phải ngắt publisher đang mở; không chỉ kiểm tra một lần lúc kết nối.
- PIN được server tạo bằng CSPRNG không modulo bias, ví dụ Node.js `crypto.randomInt`, giữ số 0 ở đầu. PIN xác thực theo cặp slug và meeting, không cần duy nhất toàn hệ thống; slug phải unique. Server lưu cả PIN gốc và hash có salt; kiểm tra PIN viewer qua hash. Không log, gửi PIN trong URL, hoặc trả PIN qua metadata/API cho người không phải owner.
- Theo yêu cầu, PIN gốc được lưu có thể đọc trong DB để owner lấy lại; không tự xóa PIN chỉ vì meeting kết thúc hoặc share bị thu hồi. Việc này làm lộ PIN nếu DB/backup bị đọc trái phép; hash không giảm rủi ro đó. Bảo vệ quyền đọc DB và backup, chỉ trả PIN cho owner đã xác thực qua HTTPS. Thời hạn lưu tối đa và chính sách xóa, kể cả bản sao lưu, chưa được chốt và phải được xác định trước rollout.
- Tạo meeting/share và PIN theo `ownerId + clientMeetingId` trong transaction: retry song song hoặc sau mất response trả cùng meeting/slug/PIN khi share còn live, không âm thầm đổi PIN. Share đã kết thúc hoặc bị thu hồi phải bị từ chối, không kích hoạt lại bằng retry.
- Không triển khai tính năng đổi PIN trong phạm vi này. Với share cũ chỉ có hash, không thể khôi phục PIN từ hash: owner cung cấp lại PIN cũ, server xác thực PIN với hash hiện có rồi mới lưu PIN gốc tương ứng; PIN sai bị từ chối, không đổi hash hay kích hoạt lại share. Khi chưa xác thực được PIN cũ, không có PIN gốc để trả lại. Việc lưu PIN gốc không đồng nghĩa cho phép viewer truy cập sau khi meeting kết thúc.
- Đây là thay đổi auth, protocol và schema: áp dụng quyết định thay đồng bộ HTTP/auth khi chưa có người dùng ở mục dưới; giữ phiên bản WebSocket theo `MIN_SUPPORTED_PROTOCOL`. Không cho đường chuyển tiếp bỏ qua owner, entitlement, trạng thái share hoặc làm lộ PIN.

### Hợp đồng PR 10 — thay thế đồng bộ khi còn phát triển

**Đã được duyệt:** dự án chưa có người dùng, nên web, realtime và extension chuyển cùng lúc sang
hợp đồng mới; không giữ API chọn PIN hoặc publisher token cũ. WebSocket vẫn nhận hai phiên bản
wire `MIN_SUPPORTED_PROTOCOL=1` và `PROTOCOL_VERSION=2`; điều này không có nghĩa HTTP client cũ
hay publisher token cũ còn dùng được. Đăng nhập extension không tự tạo share hoặc mở publisher.
Endpoint cũ `POST /api/auth/extension-token` trả `410 extension_sign_in_required` cho web session
đã xác thực; không còn issuer ghi token publisher riêng. Bảng legacy được giữ để migration additive.

### Luồng hiện tại của `POST /api/extension/share`

Mã nguồn: [route handler](../../apps/web/src/app/api/extension/share/route.ts),
[middleware xác thực](../../apps/web/src/lib/auth/api-middleware.ts),
[schema request/response](../../packages/protocol/src/auth.ts).
Hai endpoint dùng chung [xử lý PIN](../../apps/web/src/lib/shares/create-share.ts).

1. **Xác thực:** `withExtensionAuth` đọc header Bearer, kiểm tra định dạng rồi gọi
   `getExtensionSession`. Hàm này đối chiếu hash token trong DB, thời hạn, trạng thái consumed/revoked
   và thiết bị chưa bị thu hồi. Không hợp lệ trả `401`; handler chỉ nhận actor đã xác thực.
   Cookie phiên web không thay thế Bearer ở endpoint này.
2. **Kiểm tra đầu vào và quyền:** body phải đúng `ExtensionShareRequestSchema`, gồm
   `clientMeetingId`, `title`, `sourceLanguage`, `startedAt` và `legacyPin` tùy chọn (6–12 chữ số).
   `startedAt` là thời gian epoch mili giây. Body sai trả `400 invalid_input`.
   Cần cả `publish.live` và `share.pin_link`; đăng nhập thành công không đồng nghĩa được chia sẻ.
3. **Transaction và retry:** khóa hàng user bằng `FOR UPDATE`, rồi tìm meeting theo
   `ownerId + clientMeetingId` với khóa meeting. Cả hai endpoint cùng khóa owner trước meeting,
   kể cả khi dùng client meeting ID khác nhau, để kiểm tra quota trước khi tạo meeting.
   Meeting live được dùng lại; meeting ended trả `409 meeting_ended`.
   Quota `meetings.live_concurrent` chỉ được cộng thêm khi cần tạo meeting mới.
   Lỗi ném trong transaction làm rollback các thay đổi của request.
4. **Share đã tồn tại:** khóa share; share bị tắt, hết hạn hoặc thiếu hash trả `409 share_conflict`.
   Nếu có `pinPlain`, xác minh nó khớp hash trước khi dùng lại.
   Nếu chỉ có hash legacy, owner phải gửi PIN cũ đúng để lưu thêm `pinPlain`;
   PIN sai trả `409 invalid_pin`, thiếu PIN trả `409 legacy_pin_required`.
   Mọi `legacyPin` được gửi đều phải khớp hash, kể cả khi đã có PIN gốc.
   Nhánh này không đổi hash, slug, hạn/quyền download hoặc bật lại share bị tắt.
5. **Share mới:** server sinh PIN 6 chữ số bằng
   `randomInt`, giữ số 0 ở đầu. Gửi `legacyPin` cho share mới bị từ chối, không dùng làm PIN mới.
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
`{legacyPin}` chỉ phục hồi share hash-only. `expiresAt` và `allowDownload` chỉ áp dụng khi tạo mới;
`allowTranscriptAfter` chỉ nhận `false`. Trường `pin` cũ bị từ chối, không còn thao tác đổi PIN.

**Consent và lỗi ở extension:** chỉ nút chia sẻ mới gọi API và mở publisher; hello không gửi transcript.
Sau welcome, extension chỉ nhận segment có thời điểm bắt đầu sau mốc chia sẻ; utterance cũ finalize muộn
và bản dịch của segment chưa chia sẻ đều không được gửi. Lỗi API, WebSocket, ACK hoặc đóng kết nối
được hiển thị; capture local tiếp tục. Owner bấm chia sẻ lại để lấy cùng PIN và resume từ sequence
đã commit, không tự backfill nội dung trong thời gian mất kết nối. Stop/logout đóng publisher;
nếu không gửi được `meeting.end`, gọi API stop bằng phiên hiện tại và cảnh báo khi không xác nhận được.

### Runbook PR 10 và cổng rollout

**ROLLOUT BLOCKED:** chưa chốt thời hạn tối đa/xóa PIN gốc và các bản backup. Không tự xóa PIN
khi ended/revoked và không được xem việc code/test hoàn tất là phê duyệt triển khai.

1. Chốt người chịu trách nhiệm, thời hạn lưu/xóa PIN, backup và quy trình restore/xóa bản sao.
   DB/backup phải mã hóa khi lưu/truyền, tài khoản ứng dụng theo least privilege; chỉ operator
   được duyệt mới có quyền đọc backup. Không xuất PIN/nội dung/token vào log, issue hoặc fixture.
2. Sao lưu bằng `pg_dump --format=custom --file=<protected-backup-file> <database>` qua cơ chế
   cấp credential an toàn; không đưa secret vào command history. Xác minh restore vào DB cô lập.
3. Với PostgreSQL local riêng cho test, đặt `DB_TEST_ADMIN_URL` trỏ localhost/loopback, tên DB
   bắt đầu bằng `test`. Chạy `corepack pnpm --filter @lst/db test:integration` và
   `corepack pnpm --filter @lst/web test:integration`. Harness chỉ tạo/xóa database test ngẫu nhiên.
   Test gồm nâng cấp 0007→0008 bảo toàn hash/slug/revocation, concurrent create/retry/quota,
   writer web+extension, rollback và phục hồi PIN chỉ owner.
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

### Kết quả kiểm chứng PR 10 trong môi trường hiện tại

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

## Kiến trúc realtime và xem lại cuộc họp — đã chốt

- Giữ `apps/realtime` là service Node.js/Fastify độc lập với Next.js web, nhưng giai đoạn này chạy tối đa **một instance/một process** realtime, kể cả khi rollout. Không dùng autoscaling hoặc chạy instance cũ/mới đồng thời. Web xử lý đăng nhập, API quản lý cuộc họp/share, xác thực PIN và quyền đọc; realtime xử lý kết nối dài hạn từ publisher và SSE viewer. Hai service dùng chung PostgreSQL và `@lst/protocol`.
- Extension gửi event có version qua WebSocket `/v1/publish`. Realtime ghi nội dung, event phục vụ replay và sequence theo meeting trong cùng transaction PostgreSQL; ACK chỉ sau commit. Sau commit, cùng process phát event tới các SSE subscriber của meeting bằng registry trong bộ nhớ. Retry/resume dùng sequence để tránh ghi trùng.
- SSE là phương thức phát nội dung live tới viewer. Không bổ sung Redis Pub/Sub, message broker, worker hay service mới cho luồng realtime; Redis hiện có cho mục đích khác không bị thay đổi. Registry trong bộ nhớ chỉ chứa kết nối đang hoạt động, không phải nguồn dữ liệu chuẩn; khi reconnect, dùng `Last-Event-ID`/sequence để đọc phần thiếu từ PostgreSQL. Nếu event replay đã hết hạn, gửi snapshot mới nhất quán.
- Event phục vụ replay có thời hạn **24 giờ tính từ khi event được ghi**; event hết hạn không được replay và phải được dọn khỏi DB. Cơ chế dọn và chính sách backup phải được thiết kế trong giới hạn một process realtime, không thêm service. Event replay có thể chứa nội dung cuộc họp, không phải usage event; bảo vệ như nội dung và không log payload. Snapshot fallback và lịch sử owner vẫn tuân thủ các quyền, retention tương ứng.
- Đăng ký subscriber trước khi đọc snapshot cùng mốc sequence nhất quán; sau snapshot phát các event lớn hơn mốc, loại trùng theo sequence. Nếu phát event thất bại hoặc không đảm bảo tính liên tục, đóng SSE để viewer reconnect và đồng bộ lại từ PostgreSQL; không âm thầm bỏ sót event.
- API web có thể kết thúc meeting hoặc thu hồi share trực tiếp trong DB mà không qua process realtime. Realtime phải kiểm tra định kỳ trạng thái/phiên/quyền từ DB và trước khi phát nội dung, ngắt kết nối khi không còn hợp lệ; không phụ thuộc notification qua Redis. Chốt khoảng kiểm tra tối đa và kiểm thử thời gian thu hồi trước rollout; lỗi kiểm tra không được tiếp tục cấp nội dung.
- Một instance là điểm lỗi đơn: restart/deploy làm gián đoạn mọi kết nối live, không đảm bảo high availability. Extension và viewer phải tự reconnect, hiển thị trạng thái mất kết nối, replay event đã lưu; event tạm không bền có thể mất. Cần kiểm thử restart, giới hạn bộ nhớ/kết nối và theo dõi lỗi. Việc mở rộng nhiều instance/broker là quyết định riêng về sau.
- PIN chỉ dùng để mở quyền xem qua API web. API xác minh PIN rồi cấp quyền xem ngắn hạn, chỉ đọc, giới hạn theo meeting; không đặt PIN hay access token trong URL/log. Viewer công khai bị ngắt/từ chối khi meeting kết thúc.
- Chủ cuộc họp được xem lại nội dung đã lưu trong `/app/meetings` sau khi kết thúc, theo permission và `history.retention_days`. Chỉ dữ liệu phát sinh sau khi server chấp nhận chia sẻ mới có trên web; phiên không chia sẻ và transcript phát sinh trước thời điểm chia sẻ vẫn chỉ có ở extension.

**Khoảng cách với đích V1:** luồng PR 10 được mô tả ở trên; vẫn còn cổng vận hành và xác minh PostgreSQL.
Public viewer hiện trả snapshot qua API, chưa phát SSE; API hiện có thể cho xem meeting đã kết thúc
theo cờ share, cần chặn public access khi meeting ended. API `/app/meetings` đã có danh sách/chi tiết/nội dung
owner và áp dụng retention.

### Luồng realtime hiện tại và giới hạn

Mã nguồn: [WebSocket server](../../apps/realtime/src/server.ts) và
[database adapter](../../apps/realtime/src/persistence.ts).
SSE/fan-out/replay trong kiến trúc đích bên trên thuộc PR 11, chưa được bổ sung trong PR 10.

1. `/v1/publish` nhận JSON qua WebSocket, validate bằng protocol schema và kiểm tra phiên bản
   khi nhận `hello`. `authenticate` đối chiếu token phiên extension trong DB; `openSession`
   kiểm tra quyền, owner, meeting live và share enabled trước khi trả `welcome` cùng `lastSeq`.
   Không tạo meeting trong realtime; extension phải tạo share qua API web trước.
2. Token phiên device phải còn hạn, chưa consumed/revoked, thiết bị/user còn hợp lệ. Quyền dùng
   cùng cờ `AUTH_ROLE_ID_READ_ENABLED` như web, admin baseline và override chưa hết hạn;
   user/role không hợp lệ bị từ chối. Luôn yêu cầu cả `publish.live` và `share.pin_link`.
3. Event được xử lý tuần tự theo từng socket. Kiểm tra lại phiên, owner, meeting live,
   share enabled/chưa hết hạn và entitlement trước event, kể cả duplicate/interim; khi idle
   kiểm tra mỗi 5 giây. DB lỗi/timeout thì fail closed, không chờ event kế tiếp để thu hồi.
   Trong transaction, khóa hàng meeting để tuần tự hóa các writer.
   Sequence đã ghi được bỏ qua; sequence bị hổng làm rollback. Nội dung và `lastSeq` commit cùng nhau,
   chỉ sau đó mới cập nhật sequence trong bộ nhớ và ACK. Interim không lưu bền và không ACK.
   Segment đổi offset giây thành mili giây; translation, speaker và summary dùng upsert theo khóa tương ứng.
4. Denial hoặc lỗi kiểm tra trả lỗi fatal và đóng socket; event đã xếp hàng không được tiếp tục
   ghi sau khi kết nối bị deny. `meeting.end` được commit, ACK rồi đóng kết nối.
   Không log payload, token/PIN hoặc raw database error.

**Chưa có:** event log replay 24 giờ và SSE/fan-out. Khoảng 5 giây là lịch kiểm tra idle,
timeout kiểm tra/lưu là 5 giây; thu hồi idle có thể cần gần 10 giây cộng độ trễ scheduler,
không phải cam kết thu hồi trong đúng 5 giây. Timeout không hủy được thao tác DB/commit đã
dispatch; transaction kiểm tra cancellation trước commit, nhưng vẫn cần kiểm chứng cạnh tranh
trên PostgreSQL thật. Không hỗ trợ publisher token một giờ cũ.

## Thời hạn xem nội dung cuộc họp — đã chốt trong PR 8

- Cuộc họp đang diễn ra cho phép đọc nội dung theo permission, kể cả khi `history.retention_days` là `0`.
- Cuộc họp đã kết thúc được đọc trong khoảng thời gian tính từ `ended_at`; khi đạt thời hạn thì chặn. `0` chặn ngay sau khi kết thúc; `-1` là không giới hạn.
- Nếu cuộc họp đã kết thúc nhưng không có `ended_at` hợp lệ, không trả nội dung. Metadata vẫn theo permission riêng.
- Viewer công khai cần PIN riêng, `publish.live` và `share.pin_link`, nhưng chỉ được đọc khi meeting live; viewer không được xem lại nội dung sau khi meeting ended. Admin bỏ qua retention trong trang riêng nhưng chỉ đọc nội dung meeting của chính mình.
- Các quy tắc này chỉ chặn quyền đọc, không xóa dữ liệu. Role tùy chỉnh không được bypass entitlement.
