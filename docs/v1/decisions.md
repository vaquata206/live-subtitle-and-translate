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
- Đăng nhập độc lập với quyền chia sẻ; extension hiển thị thông tin người dùng, gói đang sử dụng và đăng xuất. Token tài khoản không cấp quyền publisher.
- URL web của dự án được cấu hình lúc build extension bằng `VITE_WEB_APP_URL`; người dùng không nhập thủ công địa chỉ realtime hoặc token.
- Chỉ publish khi người dùng bấm **Chia sẻ cuộc họp**. Server kiểm tra `publish.live` và `share.pin_link`; từ chối không làm dừng phiên cục bộ.
- Khi chia sẻ được chấp nhận, extension hiển thị link viewer và PIN riêng 6–12 chữ số. Viewer không cần đăng nhập, nhưng PIN là bắt buộc.
- Chỉ gửi transcript phát sinh sau khi server chấp nhận chia sẻ; không đồng bộ ngược nội dung phát sinh trước đó trong phiên.
- Viewer công khai chỉ truy cập khi meeting live; khi meeting ended thì chặn link/PIN. Lịch sử trong trang riêng của chủ cuộc họp vẫn theo `history.retention_days`.

## Thời hạn xem nội dung cuộc họp — đã chốt trong PR 8

- Cuộc họp đang diễn ra cho phép đọc nội dung theo permission, kể cả khi `history.retention_days` là `0`.
- Cuộc họp đã kết thúc được đọc trong khoảng thời gian tính từ `ended_at`; khi đạt thời hạn thì chặn. `0` chặn ngay sau khi kết thúc; `-1` là không giới hạn.
- Nếu cuộc họp đã kết thúc nhưng không có `ended_at` hợp lệ, không trả nội dung. Metadata vẫn theo permission riêng.
- Viewer công khai cần PIN riêng, `publish.live` và `share.pin_link`, nhưng chỉ được đọc khi meeting live; viewer không được xem lại nội dung sau khi meeting ended. Admin bỏ qua retention trong trang riêng nhưng chỉ đọc nội dung meeting của chính mình.
- Các quy tắc này chỉ chặn quyền đọc, không xóa dữ liệu. Role tùy chỉnh không được bypass entitlement.
