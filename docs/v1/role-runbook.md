# Runbook role V1

## Trước khi áp migration

Tạo và kiểm tra bản sao lưu PostgreSQL trước khi thay đổi schema hoặc dữ liệu:

```sh
pg_dump --format=custom --file=<backup-file> <database>
```

Lên lịch migration vào khung giờ ít tải. Việc thêm FK có kiểm tra dữ liệu hiện tại và tạo index thông thường trên `users.role_id` có thể giữ khóa hoặc làm chậm thao tác ghi trong lúc migration chạy.

Sau khi cấu hình `DATABASE_URL` cho đúng môi trường qua secret manager hoặc biến môi trường, operator chạy:

```sh
corepack pnpm --filter @lst/db db:migrate
```

Lệnh áp migration mới vào schema hiện tại, seed role theo key ổn định và backfill `users.role_id`. Seed dùng `ON CONFLICT` theo key; backfill chỉ cập nhật dòng đang có `role_id IS NULL`, nên chạy lại không tạo bản ghi trùng và không đổi mapping đã có.

## Gán admin đầu tiên

Không có bootstrap UI. Sau khi user đầu tiên đã đăng ký, lấy ID của user qua quy trình vận hành được phê duyệt; không đưa email hoặc thông tin tài khoản vào audit/log. Mở transaction và thay UUID ví dụ dưới đây bằng ID thật:

```sql
BEGIN;

DO $$
DECLARE
  updated_rows integer;
BEGIN
  UPDATE users
  SET role = 'admin'::user_role,
      role_id = (SELECT id FROM roles WHERE key = 'admin')
  WHERE id = '00000000-0000-4000-8000-000000000001'::uuid
    AND EXISTS (SELECT 1 FROM roles WHERE key = 'admin');

  GET DIAGNOSTICS updated_rows = ROW_COUNT;
  IF updated_rows <> 1 THEN
    RAISE EXCEPTION 'Expected to update exactly one user; updated %', updated_rows;
  END IF;
END $$;

SELECT u.id, u.role, r.key AS role_key
FROM users AS u
JOIN roles AS r ON r.id = u.role_id
WHERE u.id = '00000000-0000-4000-8000-000000000001'::uuid;

-- Xác nhận đúng một dòng được trả về và role_key = 'admin' trước khi chạy COMMIT.
-- Nếu kiểm tra không đạt, chạy ROLLBACK.
COMMIT;
```

Giữ `users.role` và `users.role_id` đồng bộ khi operator gán role trong giai đoạn tương thích. PR 3 sẽ bổ sung dual-write cho các luồng ứng dụng.

## Quay lại

Nếu cần rollback phiên bản ứng dụng, quay về app cũ đọc `users.role`. Giữ bảng/cột mới và dữ liệu mapping để hỗ trợ rollout tiếp theo. Không chạy down migration xóa `users.role_id`, bảng role/permission hoặc enum cũ. Xóa cột/enum legacy chỉ có thể được xem xét trong task contract riêng đã được duyệt.

## Trạng thái tài khoản và quyền quản lý (issue #4)

Sao lưu PostgreSQL trước khi áp dụng migration như hướng dẫn ở trên, sau đó chạy `corepack pnpm --filter @lst/db db:migrate`. Migration bổ sung enum `account_status` và cột `users.account_status`; mọi tài khoản hiện có được khởi tạo là `active`, và tài khoản mới nhận mặc định `active`. Các giá trị `locked` và `deleted` (xóa mềm) được lưu giữ độc lập, không xóa user hoặc dữ liệu liên quan.

Migration cập nhật permission catalog lên phiên bản 2 và seed `user.manage` cho riêng role hệ thống `admin`; không cấp mặc định quyền này cho role `user` hoặc role tùy chỉnh. `users.read` vẫn là quyền đọc chi tiết riêng. Việc thêm schema/catalog không tự thay đổi đăng nhập, API hay thu hồi phiên. Mọi thay đổi auth hoặc ngữ nghĩa permission ngoài hợp đồng đã duyệt ở issue #3/#4 cần được chủ sở hữu phê duyệt trước khi triển khai.

Rollback ứng dụng phải giữ enum/cột `account_status`, dữ liệu trạng thái, catalog và grants; không chạy down migration hoặc chuyển `locked`/`deleted` về `active`. Trước khi phát hành code dùng trạng thái để chặn đăng nhập, chỉ được rollback sang phiên bản tương thích vẫn thực thi trạng thái đó; không rollback sang phiên bản bỏ qua trạng thái nếu có tài khoản bị khóa/xóa mềm.
