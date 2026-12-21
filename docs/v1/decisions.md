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
- Theo yêu cầu, PIN gốc được lưu có thể đọc trong DB để trả cùng PIN khi owner retry tạo share sau mất response. Việc này làm lộ PIN nếu DB/backup bị đọc trái phép; hash không giảm rủi ro đó. Bảo vệ quyền đọc DB và backup, chỉ trả PIN cho owner đã xác thực qua HTTPS, và định nghĩa thời hạn lưu/xóa PIN gốc trước rollout.
- Tạo meeting/share và PIN theo `ownerId + clientMeetingId` trong transaction: retry song song hoặc sau mất response trả cùng meeting/slug/PIN khi share còn live, không âm thầm đổi PIN. Share đã kết thúc hoặc bị thu hồi phải bị từ chối, không kích hoạt lại bằng retry.
- Đây là thay đổi auth, protocol và schema: rollout phải xét extension đã cài theo `MIN_SUPPORTED_PROTOCOL`, phiên bản API, tương thích dữ liệu share cũ chỉ có hash và kế hoạch quay lại. Không cho đường tương thích bỏ qua owner, entitlement, trạng thái share hoặc làm lộ PIN; chốt cách xử lý share cũ trước khi code.

## Kiến trúc realtime và xem lại cuộc họp — đã chốt

- Giữ `apps/realtime` là service Node.js/Fastify độc lập với Next.js web, nhưng giai đoạn này chạy tối đa **một instance/một process** realtime, kể cả khi rollout. Không dùng autoscaling hoặc chạy instance cũ/mới đồng thời. Web xử lý đăng nhập, API quản lý cuộc họp/share, xác thực PIN và quyền đọc; realtime xử lý kết nối dài hạn từ publisher và SSE viewer. Hai service dùng chung PostgreSQL và `@lst/protocol`.
- Extension gửi event có version qua WebSocket `/v1/publish`. Realtime ghi nội dung, event phục vụ replay và sequence theo meeting trong cùng transaction PostgreSQL; ACK chỉ sau commit. Sau commit, cùng process phát event tới các SSE subscriber của meeting bằng registry trong bộ nhớ. Retry/resume dùng sequence để tránh ghi trùng.
- SSE là phương thức phát nội dung live tới viewer. Không bổ sung Redis Pub/Sub, message broker, worker hay service mới cho luồng realtime; Redis hiện có cho mục đích khác không bị thay đổi. Registry trong bộ nhớ chỉ chứa kết nối đang hoạt động, không phải nguồn dữ liệu chuẩn; khi reconnect, dùng `Last-Event-ID`/sequence để đọc phần thiếu từ PostgreSQL. Nếu event replay đã hết hạn, gửi snapshot mới nhất quán.
- Đăng ký subscriber trước khi đọc snapshot cùng mốc sequence nhất quán; sau snapshot phát các event lớn hơn mốc, loại trùng theo sequence. Nếu phát event thất bại hoặc không đảm bảo tính liên tục, đóng SSE để viewer reconnect và đồng bộ lại từ PostgreSQL; không âm thầm bỏ sót event.
- API web có thể kết thúc meeting hoặc thu hồi share trực tiếp trong DB mà không qua process realtime. Realtime phải kiểm tra định kỳ trạng thái/phiên/quyền từ DB và trước khi phát nội dung, ngắt kết nối khi không còn hợp lệ; không phụ thuộc notification qua Redis. Chốt khoảng kiểm tra tối đa và kiểm thử thời gian thu hồi trước rollout; lỗi kiểm tra không được tiếp tục cấp nội dung.
- Một instance là điểm lỗi đơn: restart/deploy làm gián đoạn mọi kết nối live, không đảm bảo high availability. Extension và viewer phải tự reconnect, hiển thị trạng thái mất kết nối, replay event đã lưu; event tạm không bền có thể mất. Cần kiểm thử restart, giới hạn bộ nhớ/kết nối và theo dõi lỗi. Việc mở rộng nhiều instance/broker là quyết định riêng về sau.
- PIN chỉ dùng để mở quyền xem qua API web. API xác minh PIN rồi cấp quyền xem ngắn hạn, chỉ đọc, giới hạn theo meeting; không đặt PIN hay access token trong URL/log. Viewer công khai bị ngắt/từ chối khi meeting kết thúc.
- Chủ cuộc họp được xem lại nội dung đã lưu trong `/app/meetings` sau khi kết thúc, theo permission và `history.retention_days`. Chỉ dữ liệu phát sinh sau khi server chấp nhận chia sẻ mới có trên web; phiên không chia sẻ và transcript phát sinh trước thời điểm chia sẻ vẫn chỉ có ở extension.

**Khoảng cách giữa mã hiện tại và đích V1:** API chia sẻ hiện kiểm tra cả `publish.live` và `share.pin_link`, nhận PIN do extension tạo và cấp token một giờ riêng. Realtime hiện xác thực token đó qua `extension_access_tokens`, còn `openSession` chỉ kiểm tra lại `publish.live`. Đích V1 chuyển sang dùng cùng token phiên extension, tạo/lưu PIN ở server và thực thi các kiểm tra nêu trên. Public viewer hiện trả snapshot qua API, chưa phát SSE; API hiện có thể cho xem meeting đã kết thúc theo cờ share, cần chặn public access khi meeting ended. API `/app/meetings` đã có danh sách/chi tiết/nội dung owner và áp dụng retention.

## Thời hạn xem nội dung cuộc họp — đã chốt trong PR 8

- Cuộc họp đang diễn ra cho phép đọc nội dung theo permission, kể cả khi `history.retention_days` là `0`.
- Cuộc họp đã kết thúc được đọc trong khoảng thời gian tính từ `ended_at`; khi đạt thời hạn thì chặn. `0` chặn ngay sau khi kết thúc; `-1` là không giới hạn.
- Nếu cuộc họp đã kết thúc nhưng không có `ended_at` hợp lệ, không trả nội dung. Metadata vẫn theo permission riêng.
- Viewer công khai cần PIN riêng, `publish.live` và `share.pin_link`, nhưng chỉ được đọc khi meeting live; viewer không được xem lại nội dung sau khi meeting ended. Admin bỏ qua retention trong trang riêng nhưng chỉ đọc nội dung meeting của chính mình.
- Các quy tắc này chỉ chặn quyền đọc, không xóa dữ liệu. Role tùy chỉnh không được bypass entitlement.
