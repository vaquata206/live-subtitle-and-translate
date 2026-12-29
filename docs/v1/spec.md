# Đặc tả V1

**Trạng thái:** đăng nhập extension, chia sẻ, WebSocket ingest, PostgreSQL persistence, API lịch sử owner và viewer SSE đã có; việc nghiệm thu vận hành và phục hồi toàn diện vẫn đang tiếp tục.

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
- PIN gốc được giữ lại để owner đã xác thực có thể lấy lại khi share còn hợp lệ, không tự xóa khi kết thúc/thu hồi; PIN và backup áp dụng chính sách dữ liệu thông thường theo [decisions.md](./decisions.md). Không có luồng nhập/khôi phục PIN cũ hoặc đổi PIN trong extension, web hay API tạo share. Share chỉ có hash nhưng thiếu PIN gốc bị từ chối, không tự đổi PIN; owner cần bắt đầu cuộc họp mới để chia sẻ.
- Viewer công khai chỉ đọc nội dung trong thời gian cuộc họp live. Khi phiên kết thúc, viewer từ chối truy cập kể cả khi có đường dẫn và PIN; lịch sử của chủ cuộc họp trên dashboard vẫn theo quyền và retention hiện hành.
- Quyền phải được kiểm tra phía server tại điểm cấp quyền/tạo chia sẻ và điểm đọc viewer; ẩn hoặc khóa nút ở extension chỉ là UX, không thay thế kiểm soát truy cập.
- Extension dùng cùng token phiên đăng nhập để gọi API web và xác thực WebSocket realtime, không cấp publisher token riêng. Đăng nhập không tự cho phép gửi nội dung: realtime kiểm tra owner, meeting/share còn live và cả `publish.live` lẫn `share.pin_link` trước khi chấp nhận publish.

### Bổ sung đã chốt: dừng/tiếp tục và màn hình Chia sẻ (đã có code, chờ nghiệm thu)

- Đang chia sẻ không hiện lại nút **Chia sẻ cuộc họp**; hiện **Dừng chia sẻ**. Dừng là pause, không dừng capture local hoặc kết thúc meeting. Sau xác nhận pause, hiện **Tiếp tục chia sẻ**.
- Bật/tắt nhiều lần trong cùng capture giữ một meeting, cùng link và PIN. Meeting paused vẫn live, vẫn tính một slot quota hiện tại; không tạo meeting mới hoặc tính tăng số meeting mỗi lần tiếp tục.
- Resume là thao tác chủ động, server kiểm tra owner/quyền/trạng thái lại; không hồi sinh ended/revoked/expired. Không gửi bù nội dung local trong khoảng paused, kể cả utterance finalize muộn hay bản dịch liên quan.
- Viewer khi paused vẫn xem snapshot đã chia sẻ với PIN/quyền hợp lệ, có thông báo và dòng log dừng/đóng chia sẻ. Event đã được nhận để phát sớm trước pause có thể vẫn đang đến viewer protocol 3 trở lên; nội dung phát sinh trong khoảng paused không được gửi bù. Khi resume nhận dữ liệu mới tự động qua SSE; paused khác ended, không thông báo meeting đã kết thúc nếu mới chỉ dừng chia sẻ.
- Đóng/mở panel không làm mất trạng thái hoặc tự tạo share. Mất kết nối không được coi là pause đã được server xác nhận.
- QR luôn nằm trên đường dẫn và PIN. URL đầy đủ được xuống dòng ở panel hẹp, không bị che/cắt hoặc cần cuộn ngang; có thể sao chép đúng giá trị.
- Kết thúc capture/đóng tab capture/logout yêu cầu kết thúc meeting thật. Nếu có outbox, extension gửi event chờ rồi gửi `meeting.end`; nếu không thể xác nhận, phiên cục bộ dừng, outbox được giữ và người dùng có thể thử lại khi không có phiên đang ghi. Không ép kết thúc bằng API stop khi còn outbox. Nếu không có outbox, extension dùng API stop, chẳng hạn khi share đang paused. Public viewer sau ended bị từ chối theo PR 11.

## Kiến trúc realtime và xem lại cuộc họp

- `apps/realtime` là service Node.js riêng dùng Fastify và WebSocket. Extension publish theo giao thức có version tại `/v1/publish`; schema và kiểm tra message dùng `@lst/protocol`.
- `apps/web` giữ trách nhiệm xác thực tài khoản, tạo share, kiểm tra PIN, phục vụ API danh sách/chi tiết và áp dụng permission, entitlement, retention. Realtime service không thay thế các kiểm tra quyền đọc của web.
- PostgreSQL dùng chung là nguồn dữ liệu chuẩn cho meeting và nội dung. Nội dung, event phục vụ replay và sequence được ghi trong cùng transaction; server chỉ ACK sau commit. Extension lưu outbox cục bộ trước khi gửi, cho phép tối đa 8 event chưa ACK và giữ event đến khi nhận ACK tương ứng. Interim segment không được lưu bền vững.
- Khi publisher đang kết nối, extension gửi ping mỗi 20 giây để duy trì WebSocket và service worker Chrome ngay cả khi cuộc họp im lặng. Ping không chứa nội dung cuộc họp, không dùng sequence hoặc outbox; server trả pong và không gửi ping cho viewer.
- Realtime là service riêng nhưng giai đoạn này chỉ chạy tối đa một instance/một process, kể cả khi rollout; không autoscale hoặc chạy hai bản song song. Sự cố/restart/deploy làm gián đoạn kết nối live; extension và viewer phải reconnect và đồng bộ lại.
- Viewer protocol 3 trở lên có thể nhận nội dung trực tiếp qua SSE trước DB commit và không nhận xác nhận commit riêng; viewer protocol 1–2 nhận nội dung sau commit. Nội dung phát sớm có thể chưa được lưu, biến mất khi kết nối lại hoặc bị bỏ lỡ lúc viewer tham gia. Trạng thái kết thúc chỉ phát sau commit. Không thêm Redis Pub/Sub, broker hoặc service khác cho luồng này.
- Viewer không đồng bộ định kỳ; khi luồng gián đoạn, client tự kết nối lại với backoff và gửi `Last-Event-ID` chỉ khi đã có cursor sequence bền vững. Cursor được cập nhật từ watermark snapshot hoặc SSE ID dạng sequence số của event đã commit; preview protocol 3+ không có SSE ID, còn ID `lifecycle:<revision>` không phải content sequence. Event replay hết hạn sau 24 giờ kể từ lúc ghi và có thể chứa nội dung cuộc họp. Không bảo đảm mọi preview đã phát sẽ được viewer nhận.
- Realtime dọn `viewer_events` trong process hiện có, chạy một lượt ngay khi khởi động và sau đó mỗi 60 giây; mỗi lượt xóa tối đa 500 event hết hạn. Không chạy chồng lượt; lỗi chỉ ghi error code an toàn và được thử lại ở lịch sau. Cleanup không xóa dữ liệu meeting, publisher identity hoặc lifecycle; event hết hạn vẫn bị loại khỏi replay trong lúc chờ cleanup. Index `expires_at` phục vụ truy vấn cleanup toàn cục, còn index `(meeting_id, expires_at)` tiếp tục hỗ trợ replay theo meeting.
- Mỗi kết nối đăng ký subscriber trước khi đọc snapshot. Snapshot đọc `meetings.last_seq` cùng meeting/share, segments, translations, speakers và summary/minutes trong một transaction PostgreSQL `REPEATABLE READ`; watermark được gửi kèm snapshot. Snapshot mới là nguồn phục hồi nhất quán khi reconnect; replay bắt đầu sau watermark, sự kiện đã nằm trong snapshot hoặc đã replay bị loại khỏi hàng đợi live theo sequence. Nếu replay hết hạn/không khả dụng hoặc cursor cũ hơn watermark, snapshot bao phủ nội dung đã commit đến mốc đó; preview không cập nhật cursor.
- Khi grant hết hạn hoặc bị thu hồi, kết nối mới bị từ chối và viewer dừng retry tự động, hiển thị trạng thái quyền truy cập không còn hiệu lực. Grant/token và nội dung meeting không được ghi log.
- Lỗi đồng bộ DB được ghi log bằng mã an toàn, gửi lỗi SSE rồi đóng kết nối để viewer thử lại. Hàng đợi giới hạn 64 event và socket đệm tối đa 256 KiB; subscriber vượt ngưỡng bị đóng, không âm thầm bỏ event.
- Giao thức 3 trở lên kiểm tra quyền publisher và grant viewer khi kết nối; việc thu hồi tài khoản, entitlement hoặc grant không ngắt một kết nối đang hoạt động và chỉ được áp dụng khi kết nối lại. Trạng thái meeting/share và revision vẫn được kiểm tra riêng cho publisher; event đã được chấp nhận ngay trước pause có thể vẫn đang được gửi. Giao thức 1–2 giữ kiểm tra quyền liên tục và viewer cũ chỉ nhận event đã commit. Extension thử protocol 4, 3 rồi 2 nếu server báo không hỗ trợ; server cũ không cung cấp share revision nên không tự replay outbox chưa xác nhận khi không thể xác định ranh giới an toàn.
- Outbox giới hạn 500 event và 2 MiB. Khi đầy hoặc lưu cục bộ thất bại, extension ngừng chia sẻ, thông báo và giữ phiên ghi cục bộ. Khi kết nối bị gián đoạn, các event mới vẫn được lưu vào outbox trong khi service worker còn duy trì trạng thái chia sẻ; người dùng cần thử chia sẻ lại để kết nối. Event chờ chỉ được gửi lại khi cùng meeting và share revision; sequence đã commit được xác minh bằng cách gửi lại cùng nội dung, không xóa chỉ dựa trên `welcome`. Nội dung phát sinh trong lúc thao tác kết nối lại đang thực hiện hoặc sau khi service worker mất trạng thái chỉ được giữ trong phiên cục bộ, không tự backfill. Khi chủ động tạm dừng, event chưa xác nhận không tự phát lại sau resume; người dùng được thông báo và phiên cục bộ vẫn được giữ.
- Viewer gửi PIN tới API web để xác minh. Sau khi xác minh, cấp quyền xem ngắn hạn, chỉ đọc và giới hạn theo meeting; không truyền PIN trong URL hoặc log. Kết nối SSE kết thúc hoặc bị thu hồi khi meeting kết thúc. Nếu stop API ghi `ended` trực tiếp vào PostgreSQL mà không có publisher `meeting.end`, polling viewer hiện có phải phát đúng một terminal status đã được xác thực rồi đóng kết nối; viewer giữ nội dung đã nhận và không nhận thêm content sau khi terminal state được phát hiện.
- Trang `/app/meetings` là lịch sử riêng của chủ tài khoản, không phải public viewer: meeting đã kết thúc và nội dung đã publish vẫn đọc được theo quyền/retention. Chỉ dữ liệu phát sinh sau khi server chấp nhận chia sẻ được gửi lên; transcript cục bộ trước thời điểm đó không được đồng bộ ngược.

### Luồng kỹ thuật hiện có

1. Người dùng đăng nhập bằng Google trong extension. Web xác minh OAuth ở server, tìm/tạo tài khoản và cấp extension access token; extension giữ token cục bộ. Đăng nhập chưa tạo meeting hoặc gửi transcript.
2. Khi capture bắt đầu, extension tạo session cục bộ. Người dùng bấm **Chia sẻ cuộc họp** thì extension gọi `POST /api/extension/share` bằng token phiên extension, gửi `clientMeetingId` và metadata cơ bản; không nhận PIN từ client.
3. API qua authentication middleware, validate schema, kiểm tra `publish.live` và `share.pin_link`, rồi trong transaction tìm/tạo meeting live và share. Server sinh PIN, lưu cả hash có salt và PIN gốc; trả chính xác `meetingId`, `slug`, `pin`. Retry cùng owner/client ID giữ meeting/link/PIN; không cấp publisher token riêng hoặc khôi phục PIN cũ.
4. Extension kết nối WebSocket tới `apps/realtime` tại `/v1/publish` và gửi `hello`. Server kiểm tra phiên, owner, meeting/share và entitlement; `welcome` cung cấp `ackedSeq` và, với server mới, share revision.
5. Extension lưu event có sequence vào outbox và gửi theo cửa sổ; ACK chỉ xóa event đã xác nhận. Phụ đề tạm chỉ hiển thị cục bộ, không gửi tín hiệu người đang nói đến realtime.

Protocol hiện tại là 4; server vẫn chấp nhận phiên bản 1–3 và bỏ qua `segment.interim` từ extension cũ mà không lưu, ACK hoặc phát đến viewer. Viewer mới bỏ qua `interim` từ server cũ. Khi triển khai xen kẽ, extension thử protocol 4, 3 rồi 2 nếu server báo không hỗ trợ; viewer tiếp tục dùng protocol 3 vì cách phân quyền và phát dữ liệu không thay đổi, tương thích server protocol 3. 6. Realtime kiểm tra quyền và phát sớm event live tới viewer, đồng thời xếp event vào hàng ghi theo thứ tự. Persistence khóa meeting, ghi nội dung, identity và `lastSeq` trong transaction; ACK chỉ gửi sau commit. Event trùng phải có nội dung khớp identity đã lưu. 7. Chủ tài khoản xem lịch sử qua `/api/meetings`, chi tiết qua `/api/meetings/{id}` và content qua `/api/meetings/{id}/content`; API áp dụng owner scope, permission và retention. 8. Viewer công khai gửi PIN tới `POST /api/public/meetings/{slug}/content`; server kiểm tra PIN, rate limit, entitlement và retention, rồi cấp grant ngắn hạn. Viewer dùng grant để nhận SSE và tự kết nối lại sau gián đoạn.

**Khoảng cách cần xử lý trước khi hoàn tất V1:** pause/resume và viewer SSE đã có code nhưng vẫn cần nghiệm thu đầy đủ về khôi phục, tải thực tế và vận hành. Issue #13 bổ sung kiểm tra terminal state do stop API trong polling realtime hiện có. Không coi việc code đã có là đã nghiệm thu toàn bộ V1 hoặc đã qua cổng vận hành.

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

### API quản trị danh sách và chi tiết tài khoản

- `GET /api/admin/users`, `POST /api/admin/users` và `GET /api/admin/users/{id}` yêu cầu actor đã xác thực và permission `users.read`; thiếu đăng nhập trả `401`, thiếu quyền trả `403`.
- `PATCH /api/admin/users/{id}` yêu cầu actor đã xác thực và permission `user.manage`. Body strict theo `AdminUserAccountStateRequestSchema` với `action` là `lock`, `unlock` hoặc `soft_delete`; thành công trả `AdminUserAccountStateResponseSchema` (`ok: true`, `changed`). Khóa tài khoản đã khóa và mở khóa tài khoản đang active là no-op (`changed: false`); thao tác trên tài khoản đã xóa mềm trả `409 account_deleted`.
- Mutation từ chối tự khóa/tự xóa mềm (`403 self_action_denied`), target không tồn tại (`404 not_found`), thiếu permission (`403 permission_denied`), input sai (`400 invalid_input`) và thao tác làm mất system admin active cuối cùng (`409 last_admin_required`). Lock/soft-delete cập nhật trạng thái, thu hồi web và extension sessions, đồng thời ghi audit IDs/action/metadata an toàn trong cùng transaction. Unlock không khôi phục session đã thu hồi.
- Account-state mutation và gán role tuần tự hóa theo thứ tự: khóa system-admin user rows theo ID tăng dần, khóa target user, rồi xử lý session rows theo thứ tự `web_sessions`, `device_tokens`, `device_refresh_tokens` và ID tăng dần. Khi `AUTH_ROLE_ID_READ_ENABLED=true`, role hiệu lực lấy từ `users.role_id`/`roles.key`; mapping thiếu hoặc không hợp lệ phải fail closed, không fallback sang `users.role`.
- Danh sách nhận `limit` (mặc định `25`, tối đa `100`) và `offset` (mặc định `0`). Phản hồi gồm `users`, `totalCount`, `canAssignRole` và `canManageAccount`; hai cờ quyền được tính phía server cho actor hiện tại. Client mặc định `canManageAccount` về `false` nếu gặp server cũ chưa trả trường này. Mỗi user có email nhưng không có các trường chỉ dành cho chi tiết. Danh sách được sắp theo ngày tạo rồi ID; response không được cache.
- `POST /api/admin/users` nhận `search` trong JSON body (tối đa 254 ký tự), tìm không phân biệt hoa thường theo tên, email hoặc tên role trên toàn bộ tài khoản chưa xóa mềm. Hai tùy chọn boolean `includeStatus` và `includeAuthMethods` yêu cầu bổ sung `status` và phương thức đăng nhập đã liên kết. `totalCount` tính số kết quả sau lọc; `offset` và `limit` áp dụng sau lọc. Không đưa email hoặc nội dung tìm kiếm vào URL hay log; lỗi truy vấn trả `500 internal_error` và chỉ log actor ID.
- `GET /api/admin/users/{id}?includeAuthMethods=1` yêu cầu bổ sung `authMethods`; `includeAuthMethods=0` hoặc bỏ tham số giữ response mặc định. Danh sách `authMethods` gồm provider đã liên kết và `password` nếu có mật khẩu được thiết lập; danh sách rỗng nghĩa là chưa ghi nhận phương thức. Đây là phương thức đã liên kết, không chứng minh phương thức đăng ký ban đầu. Không trả provider account ID, hash hay token.
- Các server vẫn nhận header cũ `X-LST-Include-User-Status: 1` và `X-LST-Include-Auth-Methods: 1` để tương thích client cũ; body hoặc query parameter tương ứng được ưu tiên khi cả hai cùng có. Giá trị sai trả `400 invalid_input`. Client mới gửi body cho danh sách và query parameter cho chi tiết; cần triển khai server hỗ trợ body mới trước client vì server cũ từ chối các trường body chưa biết.
- Danh sách quản trị thông thường không chứa tài khoản có trạng thái `deleted`; trạng thái `locked` vẫn được liệt kê.
- Chi tiết tra cứu theo ID vẫn trả trạng thái `deleted` để quản trị viên có thể nhận biết tài khoản đã xóa mềm. Response mặc định chỉ gồm `name`, `email`, `role`, `plan`, `status` và `createdAt`; `authMethods` chỉ xuất hiện khi client yêu cầu như trên. `plan` là `null` nếu tài khoản không có subscription trạng thái `active` hoặc `trialing`; không tìm thấy ID trả `404`, input không hợp lệ trả `400`.
- Số người dùng được gán cho từng role cũng loại trừ tài khoản đã xóa mềm, để khớp với danh sách quản trị thông thường. Tài khoản đã xóa vẫn giữ quan hệ role trong DB để bảo toàn dữ liệu và ràng buộc tham chiếu.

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
