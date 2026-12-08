# Đặc tả V1

**Trạng thái:** bản nháp để chốt yêu cầu. Chưa triển khai code.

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
- Extension → realtime → DB → web persistence cho phép meeting, segment, translation và minutes đã được phép chia sẻ hiển thị trên web. Viewer công khai chỉ xem được khi cuộc họp còn live, cần PIN riêng và tuân thủ `publish.live`, `share.pin_link` cùng entitlement tương ứng.
- Tính năng không được entitlement cấp cho user vẫn hiện trong menu kèm biểu tượng khóa và “Nâng cấp”. Admin bypass giới hạn entitlement phía server; quyền scope/privacy của dữ liệu vẫn áp dụng.
- Thay đổi quyền, gán role, đọc content own và denied cross-owner content access được audit. Audit chỉ lưu actor/target ID, action, thời gian và metadata an toàn; không lưu transcript, bản dịch, biên bản, email, token hoặc mã truy cập.

## Luồng đăng nhập và chia sẻ từ extension

**Trạng thái:** nghiệp vụ đã chốt; các thay đổi extension tương ứng chưa triển khai. Tham số URL web được nhúng/cấu hình lúc build extension bằng `VITE_WEB_APP_URL`.

- Đăng nhập extension dùng Google OAuth và cùng tài khoản với web. Đăng nhập chỉ cần để chia sẻ; ghi âm, phụ đề, dịch và lưu phiên cục bộ vẫn dùng được khi chưa đăng nhập.
- Bắt đầu capture không tự động gửi dữ liệu lên web. Chỉ khi người dùng bấm **Chia sẻ cuộc họp** thì extension mới yêu cầu xác thực và bắt đầu publish.
- Chỉ gửi segment phát sinh sau khi thao tác chia sẻ được server chấp nhận; không gửi ngược transcript đã có trước đó trong phiên.
- Server phải kiểm tra người dùng đã đăng nhập và có cả entitlement `publish.live` và `share.pin_link`. Extension hiển thị thông báo cụ thể nếu chưa đăng nhập hoặc không đủ quyền; không được publish khi bị từ chối. Phiên cục bộ tiếp tục hoạt động.
- Khi chia sẻ được chấp nhận, extension hiển thị đường dẫn viewer và PIN riêng 6–12 chữ số cho cuộc họp. Người xem không cần tài khoản nhưng phải nhập PIN hợp lệ.
- Viewer công khai chỉ đọc nội dung trong thời gian cuộc họp live. Khi phiên kết thúc, viewer từ chối truy cập kể cả khi có đường dẫn và PIN; lịch sử của chủ cuộc họp trên dashboard vẫn theo quyền và retention hiện hành.
- Quyền phải được kiểm tra phía server tại điểm cấp quyền/tạo chia sẻ và điểm đọc viewer; ẩn hoặc khóa nút ở extension chỉ là UX, không thay thế kiểm soát truy cập.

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
