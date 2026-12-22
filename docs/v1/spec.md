# Đặc tả V1

**Trạng thái:** yêu cầu và quyết định kiến trúc V1 đã chốt. Đăng nhập extension, yêu cầu chia sẻ, WebSocket ingest, PostgreSQL persistence và API lịch sử owner đã có. Việc dùng một token phiên cho web/realtime, tạo và lưu PIN phía server, và viewer live qua SSE là mục tiêu chưa triển khai.

## Mục tiêu

Sau khi đăng nhập, người dùng vào `/app`, một khu vực quản trị dùng chung có menu theo role, quyền và entitlement. V1 ưu tiên danh sách cuộc họp có thật, trang chi tiết cuộc họp và Dashboard mức sử dụng.

## Phạm vi V1

- Đăng nhập Google hiện có; tài khoản mới được gán role `user`.
- Hai role hệ thống `user` và `admin` luôn tồn tại, không thể xóa. Admin có thể tạo role tùy chỉnh và cấu hình permission từ một danh mục permission cố định trong code.
- Permission theo role điều khiển quyền quản trị và scope dữ liệu. Entitlement theo gói điều khiển tính năng sản phẩm.
- Admin đầu tiên được operator gán role trực tiếp trong DB sau khi user đăng ký; không có UI tự bootstrap admin. Role admin không chỉnh sửa, có toàn quyền quản trị và bypass entitlement sản phẩm phía server.
- Admin xem metadata toàn hệ thống, nhưng không được đọc nội dung chi tiết của cuộc họp do người khác sở hữu. Admin có thể đọc cuộc họp của chính mình theo quyền owner. Lần đọc content và lần từ chối cross-owner được audit; cấm cấp cross-owner content cho admin trong V1.
- `/app` có sidebar responsive. V1 có các mục **Dashboard** và **Cuộc họp**; role có permission phù hợp thấy thêm mục quản lý role/người dùng.
- User chỉ xem Dashboard và cuộc họp thuộc mình. Admin có permission phù hợp xem tổng hợp toàn hệ thống.
- Dashboard hiển thị phút STT (tổng giây audio / 60), token LLM (`total_tokens`) và số cuộc họp theo `started_at`, tính cả meeting live. Cho chọn tháng hoặc khoảng thời gian; mặc định tháng hiện tại, dùng múi giờ trong hồ sơ tài khoản.
- Trang Cuộc họp liệt kê cuộc họp đang diễn ra và đã kết thúc. Chọn một cuộc họp mở trang chi tiết gồm thông tin, phụ đề/bản dịch và biên bản.
- Extension → realtime → DB → web persistence cho phép meeting, segment, translation và minutes đã được phép chia sẻ hiển thị trên web. Chủ cuộc họp có thể xem lại nội dung đã lưu trong `/app/meetings` sau khi kết thúc, theo permission và `history.retention_days`; phiên chỉ lưu cục bộ không xuất hiện trên website. Viewer công khai chỉ xem được khi cuộc họp còn live, cần PIN riêng và tuân thủ `publish.live`, `share.pin_link` cùng entitlement tương ứng.
- Tính năng không được entitlement cấp cho user vẫn hiện trong menu kèm biểu tượng khóa và “Nâng cấp”. Admin bypass giới hạn entitlement phía server; quyền scope/privacy của dữ liệu vẫn áp dụng.
- Thay đổi quyền, gán role, đọc content own và denied cross-owner content access được audit. Audit chỉ lưu actor/target ID, action, thời gian và metadata an toàn; không lưu transcript, bản dịch, biên bản, email, token hoặc mã truy cập.

## Luồng đăng nhập và chia sẻ từ extension

**Trạng thái:** nghiệp vụ đã chốt; một phần luồng hiện có cần thay đổi theo quyết định bên dưới. Tham số URL web được nhúng/cấu hình lúc build extension bằng `VITE_WEB_APP_URL`.

- Đăng nhập extension dùng Google OAuth và cùng tài khoản với web. Đăng nhập chỉ cần để chia sẻ; ghi âm, phụ đề, dịch và lưu phiên cục bộ vẫn dùng được khi chưa đăng nhập.
- Bắt đầu capture không tự động gửi dữ liệu lên web. Chỉ khi người dùng bấm **Chia sẻ cuộc họp** thì extension mới yêu cầu xác thực và bắt đầu publish.
- Chỉ gửi segment phát sinh sau khi thao tác chia sẻ được server chấp nhận; không gửi ngược transcript đã có trước đó trong phiên.
- Server phải kiểm tra người dùng đã đăng nhập và có cả entitlement `publish.live` và `share.pin_link`. Extension hiển thị thông báo cụ thể nếu chưa đăng nhập hoặc không đủ quyền; không được publish khi bị từ chối. Phiên cục bộ tiếp tục hoạt động.
- Khi chia sẻ được chấp nhận, server tạo PIN ngẫu nhiên 6–12 chữ số, lưu PIN gốc cùng hash vào DB và trả PIN cùng đường dẫn viewer cho extension hiển thị. Viewer không cần tài khoản nhưng phải nhập PIN hợp lệ.
- PIN gốc được giữ lại để owner đã xác thực có thể lấy lại khi share còn hợp lệ, không tự xóa khi kết thúc/thu hồi; thời hạn lưu tối đa và chính sách xóa, kể cả backup, cần được chốt trước rollout. Không có luồng nhập/khôi phục PIN cũ hoặc đổi PIN trong extension, web hay API tạo share. Share chỉ có hash nhưng thiếu PIN gốc bị từ chối, không tự đổi PIN; owner cần bắt đầu cuộc họp mới để chia sẻ.
- Viewer công khai chỉ đọc nội dung trong thời gian cuộc họp live. Khi phiên kết thúc, viewer từ chối truy cập kể cả khi có đường dẫn và PIN; lịch sử của chủ cuộc họp trên dashboard vẫn theo quyền và retention hiện hành.
- Quyền phải được kiểm tra phía server tại điểm cấp quyền/tạo chia sẻ và điểm đọc viewer; ẩn hoặc khóa nút ở extension chỉ là UX, không thay thế kiểm soát truy cập.
- Extension dùng cùng token phiên đăng nhập để gọi API web và xác thực WebSocket realtime, không cấp publisher token riêng. Đăng nhập không tự cho phép gửi nội dung: realtime kiểm tra owner, meeting/share còn live và cả `publish.live` lẫn `share.pin_link` trước khi chấp nhận publish.

### Bổ sung đã chốt: dừng/tiếp tục và màn hình Chia sẻ (chưa triển khai)

- Đang chia sẻ không hiện lại nút **Chia sẻ cuộc họp**; hiện **Dừng chia sẻ**. Dừng là pause, không dừng capture local hoặc kết thúc meeting. Sau xác nhận pause, hiện **Tiếp tục chia sẻ**.
- Bật/tắt nhiều lần trong cùng capture giữ một meeting, cùng link và PIN. Meeting paused vẫn live, vẫn tính một slot quota hiện tại; không tạo meeting mới hoặc tính tăng số meeting mỗi lần tiếp tục.
- Resume là thao tác chủ động, server kiểm tra owner/quyền/trạng thái lại; không hồi sinh ended/revoked/expired. Không gửi bù nội dung local trong khoảng paused, kể cả utterance finalize muộn hay bản dịch liên quan.
- Viewer khi paused vẫn xem snapshot đã chia sẻ với PIN/quyền hợp lệ, có thông báo và dòng log dừng/đóng chia sẻ. Khi resume nhận dữ liệu mới tự động qua SSE; paused khác ended, không thông báo meeting đã kết thúc nếu mới chỉ dừng chia sẻ.
- Đóng/mở panel không làm mất trạng thái hoặc tự tạo share. Mất kết nối không được coi là pause đã được server xác nhận.
- QR luôn nằm trên đường dẫn và PIN. URL đầy đủ được xuống dòng ở panel hẹp, không bị che/cắt hoặc cần cuộn ngang; có thể sao chép đúng giá trị.
- Kết thúc capture/đóng tab capture/logout vẫn kết thúc meeting thật; public viewer sau ended bị từ chối theo PR 11. Kế hoạch và kiểm thử cụ thể ở [PR 10a/10b và PR 11](./tasks.md).

## Kiến trúc realtime và xem lại cuộc họp

- `apps/realtime` là service Node.js riêng dùng Fastify và WebSocket. Extension publish theo giao thức có version tại `/v1/publish`; schema và kiểm tra message dùng `@lst/protocol`.
- `apps/web` giữ trách nhiệm xác thực tài khoản, tạo share, kiểm tra PIN, phục vụ API danh sách/chi tiết và áp dụng permission, entitlement, retention. Realtime service không thay thế các kiểm tra quyền đọc của web.
- PostgreSQL dùng chung là nguồn dữ liệu chuẩn cho meeting và nội dung. Mục tiêu là ghi nội dung, event phục vụ replay và sequence trong cùng transaction, chỉ ACK sau commit; retry/resume dùng meeting ID và sequence để tránh ghi trùng. Interim segment không được lưu bền vững.
- Realtime là service riêng nhưng giai đoạn này chỉ chạy tối đa một instance/một process, kể cả khi rollout; không autoscale hoặc chạy hai bản song song. Sự cố/restart/deploy làm gián đoạn kết nối live; extension và viewer phải reconnect và đồng bộ lại.
- Mục tiêu fan-out viewer là SSE ngay trong process realtime: sau commit, service gửi event tới registry subscriber theo meeting trong bộ nhớ. Không thêm Redis Pub/Sub, broker, worker hoặc service khác cho luồng này. Registry không phải nguồn dữ liệu chuẩn; khi reconnect, SSE dùng sequence/`Last-Event-ID` để phát lại phần thiếu từ PostgreSQL hoặc gửi snapshot mới nếu event replay không còn. Event replay hết hạn sau 24 giờ kể từ lúc ghi và phải được dọn khỏi DB; event này có thể chứa nội dung cuộc họp.
- Khi viewer mới vào, đăng ký subscriber trước khi đọc snapshot cùng mốc sequence nhất quán, sau đó gửi event lớn hơn mốc và loại trùng. Nếu việc phát event bị lỗi hoặc không đảm bảo tính liên tục, ngắt SSE để client reconnect và đồng bộ lại thay vì bỏ sót âm thầm.
- Viewer gửi PIN tới API web để xác minh. Sau khi xác minh, cấp quyền xem ngắn hạn, chỉ đọc và giới hạn theo meeting; không truyền PIN trong URL hoặc log. Kết nối SSE kết thúc hoặc bị thu hồi khi meeting kết thúc.
- Trang `/app/meetings` là lịch sử riêng của chủ tài khoản, không phải public viewer: meeting đã kết thúc và nội dung đã publish vẫn đọc được theo quyền/retention. Chỉ dữ liệu phát sinh sau khi server chấp nhận chia sẻ được gửi lên; transcript cục bộ trước thời điểm đó không được đồng bộ ngược.

### Luồng kỹ thuật hiện có

1. Người dùng đăng nhập bằng Google trong extension. Web xác minh OAuth ở server, tìm/tạo tài khoản và cấp extension access token; extension giữ token cục bộ. Đăng nhập chưa tạo meeting hoặc gửi transcript.
2. Khi capture bắt đầu, extension tạo session cục bộ. Người dùng bấm **Chia sẻ cuộc họp** thì extension gọi `POST /api/extension/share` bằng token phiên extension, gửi `clientMeetingId` và metadata cơ bản; không nhận PIN từ client.
3. API qua authentication middleware, validate schema, kiểm tra `publish.live` và `share.pin_link`, rồi trong transaction tìm/tạo meeting live và share. Server sinh PIN, lưu cả hash có salt và PIN gốc; trả chính xác `meetingId`, `slug`, `pin`. Retry cùng owner/client ID giữ meeting/link/PIN; không cấp publisher token riêng hoặc khôi phục PIN cũ.
4. Extension kết nối WebSocket tới `apps/realtime` tại `/v1/publish`, rồi gửi `hello` có `protocol`, `clientVersion`, token phiên extension, `clientMeetingId` và `meetingId`. Server kiểm tra frame/schema/timeout/version, phiên, owner, meeting/share và cả hai entitlement; trả `welcome` cùng `ackedSeq`. Resume kết nối hiện tại không đồng nghĩa đã có chức năng pause/resume chia sẻ.
5. Extension đánh số các event bền vững tuần tự. Hiện tại `segment.final`, bản dịch, đổi tên speaker, summary/minutes, đổi metadata và kết thúc meeting được hỗ trợ; `segment.interim` không được lưu bền vững. Client chờ ACK trước khi lưu sequence đã xác nhận vào session cục bộ.
6. Realtime serialize xử lý event, từ chối sequence gap, bỏ qua sequence đã ghi, và gọi persistence. Persistence khóa meeting, ghi event/cập nhật `lastSeq` trong PostgreSQL transaction; chỉ khi handler hoàn tất server mới gửi ACK. WebSocket hiện chưa fan-out event sang viewer.
7. Chủ tài khoản xem lịch sử qua `/api/meetings`, chi tiết qua `/api/meetings/{id}` và content qua `/api/meetings/{id}/content`; API áp dụng owner scope, permission và retention.
8. Viewer công khai gửi PIN tới `POST /api/public/meetings/{slug}/content`; server kiểm tra PIN, rate limit, entitlement và retention rồi trả snapshot một lần. Trang viewer hiện không mở SSE nên không tự nhận event mới.

**Khoảng cách cần xử lý trước khi hoàn tất V1:** PR 10a/10b chưa có, nên hiện chưa có nút dừng chia sẻ độc lập hoặc trạng thái pause bền vững. Viewer SSE, lifecycle log và quyền xem ngắn hạn thuộc PR 11; cần chặn public access tuyệt đối khi meeting ended, kể cả share cũ cho phép xem transcript sau họp. Không coi việc code PR 10 đã có là đã nghiệm thu toàn bộ V1 hoặc đã qua cổng vận hành.

## Ngoài phạm vi V1

- Đăng nhập email/mật khẩu.
- Thanh toán, checkout hoặc tự động thay đổi gói.
- Tạo permission key tùy ý từ UI. Admin chỉ cấu hình các key đã được định nghĩa và kiểm thử trong code.
- Workspace/tổ chức nhiều tenant, SSO hoặc role nhiều cấp.
- Tìm kiếm toàn văn, export hoặc chia sẻ nâng cao ngoài các feature key và entitlement đã có. Viewer/share cơ bản dùng các bảng/feature hiện có vẫn nằm trong V1.
- Xóa dữ liệu cuộc họp, migration xóa cột role cũ, hoặc thay đổi ngược không có kế hoạch khôi phục.

> **Điều kiện dữ liệu:** persistence meeting/content hiện đi qua WebSocket realtime và API owner/share; không dùng số liệu mẫu. Chưa có writer usage cho STT/LLM managed hoặc writer audit tổng quát; STT/LLM chạy local không được tính như usage server.

## Thuật ngữ

| Thuật ngữ             | Định nghĩa V1                                                                                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Role**              | Nhóm quyền quản trị gán cho tài khoản, ví dụ `user`, `admin` hoặc role tùy chỉnh. Role hệ thống có key cố định; role `user` và `admin` không xóa được.                                |
| **Permission**        | Quyền thực hiện một thao tác hoặc đọc một scope dữ liệu. Permission có key khai báo trong code, được kiểm tra phía server.                                                            |
| **Entitlement**       | Feature flag, quota hoặc danh sách giá trị được cấp từ gói/override; kiểm tra bằng `@lst/entitlements`. Permission không thay thế entitlement.                                        |
| **Scope**             | Phạm vi tài nguyên mà một thao tác được phép đọc: `own` là tài nguyên của người dùng hiện tại; `all` là tài nguyên toàn hệ thống. Scope phải được áp dụng trong truy vấn phía server. |
| **Metadata cuộc họp** | Trường mô tả cuộc họp như ID, tiêu đề, nền tảng, trạng thái, thời gian. Không bao gồm phụ đề, bản dịch, biên bản, mã truy cập hay URL tham gia nguyên dạng.                           |
| **Nội dung cuộc họp** | Phụ đề, bản dịch và biên bản. User/admin owner đọc theo scope `own`; admin không đọc nội dung cuộc họp do user khác sở hữu trong V1.                                                  |
| **Kỳ báo cáo**        | Khoảng thời gian nửa mở `[start, end)`, lấy theo timezone của tài khoản xem báo cáo rồi chuyển sang UTC trước khi truy vấn.                                                           |

## Nguyên tắc quyền

1. Máy chủ là nơi quyết định quyền. Ẩn menu không phải là kiểm soát truy cập.
2. User tuân theo entitlement gói. Admin được resolve thành entitlement không giới hạn ở server, rồi vẫn đi qua `requireFeature`/`requireQuota`.
3. Permission content độc lập với entitlement. V1 cho phép đọc scope own; không có `meeting.content.read.all` cho admin trong V1.
4. Admin xem metadata toàn hệ thống, nhưng metadata không chứa URL tham gia nguyên dạng hoặc nội dung cuộc họp.
5. Role tùy chỉnh không tự động kế thừa quyền admin hoặc bypass entitlement.
6. Giữ cột `users.role` enum hiện tại trong giai đoạn chuyển đổi. Backfill role mới, dual-read/write các role hệ thống, rồi chỉ xem xét xóa cột cũ sau đợt triển khai tương thích và phê duyệt riêng.

## Các quyết định đã chốt

- Viewer công khai được nằm trong V1; mỗi cuộc họp dùng một mã truy cập riêng.
- Realtime là service riêng, tối đa một instance/một process; WebSocket nhận dữ liệu, PostgreSQL lưu bền, SSE phát trực tiếp cho viewer từ registry trong bộ nhớ. Không dùng Redis/broker cho luồng này; client reconnect dựa trên sequence và dữ liệu PostgreSQL.
- Chủ tài khoản xem lại meeting đã kết thúc và nội dung đã publish trong khu vực đăng nhập theo `history.retention_days`. Public viewer không được xem lại sau khi meeting kết thúc.
- Chỉ được cấp lại một permission nếu người cấp đang có permission đó. Người được cấp `roles.manage` chỉ có thể cấu hình các permission họ có quyền cấp.
- Phải chuyển/reassign toàn bộ user khỏi role tùy chỉnh trước khi xóa role.
- Admin bỏ qua `history.retention_days`, nhưng vẫn không được đọc nội dung cuộc họp người khác.
- Múi giờ mặc định là UTC; tài khoản có thể dùng múi giờ riêng. Thời gian lưu UTC và chuyển đổi khi hiển thị/báo cáo.
- Chống trùng STT bằng ID interval ổn định gắn với session; thiếu `total_tokens` thì không ghi event token.

## Tham chiếu

- [Quyền và role](./permissions.md)
- [Định nghĩa usage](./usage-metrics.md)
- [Các PR dự kiến](./tasks.md)
- Schema hiện tại: `packages/db/src/schema.ts`; role là enum `user/admin`, bảng meeting/content/usage/audit đã có.
