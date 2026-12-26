# Kế hoạch quản lý tài khoản người dùng

> Tài liệu này được giữ làm tham khảo lịch sử, không còn là nơi theo dõi tiến độ task.
> Công việc tiếp theo được quản lý tại [GitHub Issues](https://github.com/vaquata206/live-subtitle-and-translate/issues).
> Xem issue để biết phạm vi, phụ thuộc và trạng thái hiện hành.

Trạng thái lúc lập kế hoạch: **chưa triển khai**.

## Phạm vi đã thống nhất

- Chọn người dùng trong màn hình quản trị để xem tên, email, vai trò, gói cước, trạng thái và ngày tạo.
- Thêm permission `user.manage` riêng; role `admin` được cấp mặc định, role tùy chỉnh chỉ nhận khi được cấp tường minh. Server kiểm tra quyền cho từng thao tác.
- `users.read` dùng để đọc chi tiết; `user.manage` chỉ cho đổi tên hiển thị, khóa/mở khóa và xóa mềm. Đổi role vẫn dùng `users.assign_role`; đổi email hoặc gói cước không thuộc phạm vi.
- Có thể khóa và mở khóa tài khoản. Khi khóa, chặn đăng nhập và thu hồi phiên web/extension.
- Xóa là **xóa mềm**: giữ dữ liệu, chặn đăng nhập, thu hồi phiên và ẩn tài khoản khỏi danh sách quản trị thông thường. Không có chức năng khôi phục từ giao diện trong phạm vi này.
- Khóa tài khoản đã khóa hoặc mở khóa tài khoản đang hoạt động là no-op; tài khoản đã xóa mềm từ chối mọi chuyển trạng thái.
- Không được tự khóa/xóa; không được khóa/xóa quản trị viên cuối cùng, kể cả khi có các thao tác quản trị đồng thời.
- Đăng nhập Google của identity đã liên kết với tài khoản khóa/xóa mềm bị từ chối; không tạo user mới để né trạng thái xóa mềm. Mở khóa chỉ cho phép đăng nhập mới, không khôi phục phiên cũ.
- Việc khóa/xóa thu hồi phiên web và extension trong cùng transaction với đổi trạng thái. Publisher protocol 1–2 kiểm tra lại phiên trên kết nối đang mở; protocol 3 trở lên chỉ áp dụng thu hồi khi kết nối lại. Không coi thu hồi phiên là đã ngắt mọi publisher protocol 3 trở lên.

Chức năng hiện tại nằm tại `/app/admin/roles`, tab **Người dùng**. Danh sách hiện giới hạn 100 tài khoản và không trả email; thông tin chi tiết phải được phân quyền phía server, không mặc nhiên mở rộng dữ liệu trong danh sách.

## Task 1 — Chốt mô hình và ranh giới

**Phụ thuộc:** không.

- [ ] Định nghĩa các trạng thái hoạt động, khóa và xóa mềm; quy tắc chuyển trạng thái và phản hồi cho thao tác lặp hoặc không hợp lệ.
- [ ] Chốt ma trận trạng thái/lỗi: active và locked chuyển đổi được; lock locked hoặc unlock active là no-op thành công; deleted từ chối mọi mutation. Áp dụng mã lỗi ổn định cho input sai, thiếu quyền, target không tồn tại, self-action, admin cuối cùng và target đã xóa.
- [ ] Dùng `users.read` cho đọc hồ sơ, `user.manage` cho tên hiển thị/lock/unlock/soft-delete; `users.assign_role` tiếp tục sở hữu thay đổi role. Không bao gồm email hoặc subscription.
- [ ] Dùng transaction và thứ tự khóa thống nhất với role assignment: khóa các system admin theo ID ổn định rồi target user; tính lại admin active sau khi khóa. Session issuance/revocation phải khóa user trước session rows, kiểm tra trạng thái trong transaction và revoke web/extension cùng với đổi trạng thái.
- [ ] Bảo đảm last-active-admin guard đọc effective role theo cả hai chế độ `AUTH_ROLE_ID_READ_ENABLED`; mode `role_id` fail closed nếu mapping thiếu/sai, không fallback sang enum. Chỉ system role `admin` được tính là admin cuối cùng.
- [ ] Xác định Google linked identity bị chặn sau khi resolve user; soft delete giữ liên kết để email/identity không tạo tài khoản thay thế. Mở khóa không phục hồi session cũ.
- [ ] Ghi rõ protocol 1–2 recheck phiên trên kết nối publisher đang mở và protocol 3+ áp dụng thu hồi khi reconnect; chốt thứ tự deploy additive và rollback không bỏ trạng thái khóa/xóa hoặc dấu revoked.
- [ ] Yêu cầu phê duyệt trước mọi ngữ nghĩa auth/permission/data mới ngoài hợp đồng đã được duyệt ở issue #3.

**Hoàn tất khi:** có mô hình trạng thái, điều kiện từ chối, hợp đồng phiên và danh sách đường dẫn xác thực cần kiểm tra làm cơ sở cho các task sau.

## Task 2 — Schema, migration và quyền

**Phụ thuộc:** Task 1.

- [ ] Bổ sung trạng thái tài khoản bằng thay đổi schema additive; tài khoản hiện có vẫn hoạt động sau nâng cấp.
- [ ] Sinh migration bằng Drizzle; không sửa migration đã áp dụng hoặc migration sinh ra bằng tay. Thiết kế seed/catalog quyền mới tương thích cả database mới và database đã có.
- [ ] Đồng bộ catalog, schema permission, ma trận quyền và dữ liệu seed; không cấp quyền mới cho vai trò thông thường hoặc vai trò tùy chỉnh theo mặc định.
- [ ] Bổ sung kiểm thử nâng cấp từ schema cũ, dữ liệu được giữ nguyên, seed đúng và chạy lặp an toàn; giữ nguyên ý nghĩa các kiểm thử migration lịch sử.

**Hoàn tất khi:** migration và quyền có thể áp dụng an toàn cho dữ liệu hiện có và đường cấp quyền ngoài dự kiến bị từ chối.

## Task 3 — Hợp đồng API

**Phụ thuộc:** Task 1; phối hợp với Task 2.

- [ ] Bổ sung schema Zod trong `@lst/protocol` cho đầu vào, phản hồi và các thao tác liên quan, phù hợp với quy ước protocol hiện hành.
- [ ] Định nghĩa mã lỗi cho không có quyền, tài khoản không tồn tại, tự thao tác, quản trị viên cuối cùng và chuyển trạng thái không hợp lệ.
- [ ] Giữ tương thích với phiên bản protocol được hỗ trợ; thêm kiểm thử hợp đồng và cập nhật tài liệu API.

**Hoàn tất khi:** các route và client có hợp đồng thống nhất, kiểm tra đầu vào tại trust boundary.

## Task 4 — Xác thực và thu hồi phiên

**Phụ thuộc:** Task 2.

- [ ] Chặn tài khoản bị khóa/xóa mềm tại các luồng đăng nhập web và extension, bao gồm Google OAuth và trường hợp tài khoản đã liên kết.
- [ ] Thu hồi phiên web và thông tin xác thực extension khi khóa/xóa; mở khóa không tự khôi phục các phiên đã thu hồi.
- [ ] Ngăn race giữa cấp phiên và khóa/xóa; từ chối phiên cũ tại các điểm xác thực và kết nối mới.
- [ ] Kiểm tra mọi chế độ xác thực publisher trong realtime, kể cả kết nối đã mở; protocol 1–2 kiểm tra lại phiên, protocol 3 trở lên chỉ áp dụng thu hồi khi kết nối lại.
- [ ] Thêm kiểm thử đăng nhập bị chặn, phiên cũ bị từ chối, mở khóa rồi đăng nhập lại, cùng các tình huống đồng thời.

**Hoàn tất khi:** tài khoản bị khóa/xóa không thể tạo phiên hoặc dùng phiên bị thu hồi để xác thực/kết nối mới; kết nối publisher đã mở tuân theo giới hạn protocol nêu trên.

## Task 5 — API quản trị tài khoản

**Phụ thuộc:** Task 2 và Task 3; phối hợp với Task 4 về transaction thu hồi phiên.

- [ ] Thêm đọc chi tiết tài khoản và gói cước với quyền server phù hợp; chỉ trả các trường cần hiển thị.
- [ ] Thêm thao tác khóa, mở khóa và xóa mềm; validate input, kiểm tra quyền server, ghi audit bằng ID/action và thực hiện thay đổi cùng thu hồi phiên một cách nhất quán.
- [ ] Từ chối tự khóa/xóa, bảo vệ quản trị viên cuối cùng và xử lý đồng thời với việc gán/đổi vai trò.
- [ ] Ẩn tài khoản xóa mềm khỏi danh sách thông thường; kiểm tra các số đếm và thao tác vai trò liên quan để không làm sai ý nghĩa hiện tại.
- [ ] Thêm test cho đường thành công, không có quyền, input sai, tài khoản không tồn tại, trạng thái không hợp lệ, audit và race quản trị viên cuối cùng.

**Hoàn tất khi:** các ràng buộc được thực thi phía server, không phụ thuộc việc ẩn nút trên giao diện.

## Task 6 — Giao diện quản trị

**Phụ thuộc:** Task 3 và Task 5.

- [ ] Cho phép chọn người dùng bằng chuột và bàn phím để xem thông tin chi tiết đã thống nhất.
- [ ] Thêm khóa, mở khóa và xóa mềm theo quyền được server trả về; không hiển thị thao tác khôi phục tài khoản đã xóa.
- [ ] Dùng dialog xác nhận cho thao tác phá hủy/khó hoàn tác; hiển thị loading trên control và hàng liên quan, ngăn gửi trùng, báo thành công/lỗi bằng toast dùng chung.
- [ ] Giữ trạng thái tải, lỗi, không có gói và không có quyền rõ ràng; theo shell `/app`, hỗ trợ desktop/mobile, nhãn, focus, screen reader và reduced motion.
- [ ] Bổ sung kiểm thử hành vi UI, bàn phím và accessibility với dữ liệu giả.

**Hoàn tất khi:** các luồng chính và từ chối quyền dùng được, nhất quán với giao diện quản trị hiện tại.

## Task 7 — Kiểm thử tích hợp và nghiệm thu

**Phụ thuộc:** Task 4, Task 5 và Task 6.

- [ ] Chạy `lint`, `typecheck`, `test` cho từng workspace được sửa và các workspace phụ thuộc khi thay đổi `packages/*`.
- [ ] Chạy test integration PostgreSQL cho migration, quyền, transaction và race; chỉ sử dụng database kiểm thử phù hợp và fixture giả.
- [ ] Kiểm thử end-to-end đăng nhập → khóa/xóa → phiên web/extension bị từ chối; kiểm tra kết nối realtime đã mở, mở khóa, và dữ liệu cuộc họp vẫn được giữ.
- [ ] Kiểm thử người không có quyền, tự thao tác, quản trị viên cuối cùng, thao tác đồng thời và mọi chế độ đọc vai trò đang hỗ trợ.
- [ ] Chạy Playwright/axe cho màn hình quản trị và kiểm tra desktop/mobile, bàn phím; ghi rõ mọi kiểm thử không chạy được cùng lý do.

**Hoàn tất khi:** kết quả kiểm thử và các giới hạn còn lại được ghi nhận; không bỏ qua hoặc làm yếu kiểm thử để báo thành công.

## Task 8 — Tài liệu và triển khai

**Phụ thuộc:** Task 7.

- [ ] Cập nhật tài liệu API, phân quyền và vận hành với ngữ nghĩa khóa, xóa mềm, thu hồi phiên và giới hạn khôi phục.
- [ ] Ghi thứ tự triển khai migration và các dịch vụ liên quan; kiểm thử trên môi trường cô lập trước rollout.
- [ ] Viết phương án rollback không làm tài khoản bị khóa/xóa được đăng nhập lại do phiên bản cũ không kiểm tra trạng thái mới; không xóa dữ liệu khi rollback.
- [ ] Tổng hợp thay đổi, kết quả kiểm thử, rủi ro và các việc còn lại.

**Hoàn tất khi:** người triển khai có thể nâng cấp, xác minh và xử lý rollback mà không làm suy yếu trạng thái tài khoản.
