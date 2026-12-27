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

## Kiểm tra trạng thái trên đường xác thực (issue #6)

Triển khai đầy đủ các web/extension auth handlers và realtime instances có kiểm tra `account_status` trước khi cho phép thao tác quản trị khóa/xóa. Cả hai Google callback phải resolve identity liên kết trước khi cấp credential; giữ nguyên identity của soft-deleted user để callback không tạo tài khoản thay thế. Trả lỗi đăng nhập chung cho tài khoản không khả dụng và không ghi token, email hoặc thông tin đăng nhập vào log.

Web session và extension session được tạo trong transaction khóa hàng user trước, kiểm tra trạng thái `active`, rồi mới ghi session. Mọi lần dùng cookie hoặc extension bearer session đều cần trạng thái `active` ngoài các kiểm tra expiry/revocation/consumption hiện có. Khi lock/delete, mutation phải giữ cùng thứ tự khóa user rồi session rows để session được tạo trước mutation sẽ bị revoke; session được tạo sau mutation phải bị từ chối. Unlock chỉ cho phép đăng nhập mới, không khôi phục session đã revoke.

Realtime admission kiểm tra session đang active cho mọi protocol. Publisher protocol 1–2 tiếp tục recheck khi socket đang mở và đóng khi session/account bị revoke; protocol 3 trở lên chỉ kiểm tra authorization tại handshake, vì vậy account revocation không đóng socket đã thiết lập theo mode này nhưng phải chặn reconnect mới. Không đổi protocol version hoặc hành vi capture/subtitle offline/local của extension.

Khi rollout, deploy enforcement cho web và realtime trước khi bật quản lý trạng thái account; xác minh đường login, session cũ và publisher protocol 1–2/3+ trong môi trường cô lập. Nếu rollback, chỉ dùng phiên bản còn enforce trạng thái; nếu chưa có bản tương thích thì tắt cấp session/auth thay vì chạy code bỏ qua `locked`/`deleted`. Giữ nguyên state và dấu revoke trong database.

## Mutation trạng thái tài khoản (issue #8)

`PATCH /api/admin/users/{id}` chỉ dành cho actor có `user.manage`; request dùng action `lock`, `unlock` hoặc `soft_delete`. Lock/delete cập nhật account state, revoke mọi `web_sessions`, `device_tokens` và `device_refresh_tokens`, rồi ghi audit chỉ gồm actor ID, target ID, action và trạng thái trước/sau trong cùng transaction. Không ghi email, session token hoặc nội dung cuộc họp vào audit. No-op lock/unlock không tạo audit mới; unlock không mở lại session.

Trước rollout, kiểm tra lock ordering dùng chung với gán role: system-admin rows theo ID tăng dần, target user, sau đó session rows theo thứ tự bảng đã nêu trong API spec. Guard đếm system admin đang `active` theo effective role source hiện hành (`users.role`, hoặc `roles.key` khi `AUTH_ROLE_ID_READ_ENABLED=true`). Xác minh cả hai chế độ role-read và race giữa lock/delete với role demotion trên PostgreSQL thật; mutation từ chối nếu còn một admin active cuối cùng hoặc role mapping không thể xác định an toàn.

Rollback phải giữ nguyên `locked`/`deleted`, audit và dấu revoke; không chạy code cũ bỏ qua account state, không mở khóa tự động và không khôi phục session. Nếu chưa có phiên bản tương thích, tắt các endpoint/luồng cấp session thay vì làm yếu enforcement.

## Nghiệm thu rollout và rollback (issue #10)

Thực hiện theo thứ tự sau trong môi trường cô lập trước khi bật luồng quản trị tài khoản:

1. Tạo và xác minh PostgreSQL backup; chỉ áp migration additive đã được duyệt, không chạy down migration.
2. Deploy web và realtime có enforcement trạng thái tài khoản cho đăng nhập, cấp/kiểm tra session và publisher reconnect. Chưa bật thao tác quản trị nếu một trong hai service còn chạy bản không enforce trạng thái.
3. Với dữ liệu tổng hợp trên PostgreSQL test được guard, xác minh account lock/delete từ chối session web/extension cũ, unlock chỉ cho phép session mới, dữ liệu meeting được giữ lại, deleted account vắng khỏi danh sách thông thường, hai chế độ đọc role bảo vệ admin cuối cùng và publisher protocol 1–2/3+ giữ đúng semantics.
4. Chạy browser/axe trên trang quản trị ở desktop và mobile; chỉ bật quyền `user.manage` sau khi các kiểm tra cần thiết đạt hoặc đã ghi rõ kiểm tra nào không thể chạy.

Với PostgreSQL cục bộ, các lệnh dùng `.env.test.local`; helper chỉ chấp nhận database test trên loopback có tên bắt đầu bằng `test`:

```sh
corepack pnpm --filter @lst/web test:integration:local
corepack pnpm --filter @lst/realtime test:integration:local
corepack pnpm --filter @lst/web test:e2e:app:local
```

Với Neon, thay `:local` bằng `:neon` cho từng lệnh; chỉ dùng branch test tường minh, direct endpoint và branch ID khác production branch. Không trỏ test hoặc lệnh reset schema vào production.

Khi rollback ứng dụng, chỉ chọn phiên bản vẫn enforce `locked`/`deleted` trên mọi đường auth liên quan. Nếu chưa có phiên bản tương thích, tắt cấp session/auth và thao tác quản trị cho tới khi có bản phù hợp. Giữ nguyên account state, permission grants, audit và dấu revoke; không tự chuyển state về `active`, không bỏ dấu revoke, không chạy down migration và không dùng bản backup cũ để ghi đè các thay đổi sau backup mà chưa đối soát.
