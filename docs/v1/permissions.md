# Role và quyền V1

**Trạng thái:** mô hình đã chốt. Catalog permission typed, có version nằm trong `packages/db/src/permissions.ts`; DB lưu bản seed và các gán role-permission.

## Tách ba lớp quyết định

1. **Role permission:** cho phép thao tác quản trị hoặc đọc một scope dữ liệu.
2. **Entitlement:** quyết định feature/quota sản phẩm theo gói. User chỉ dùng phần được cấp; admin bypass entitlement phía server.
3. **Quyền đọc nội dung:** quyền đọc nội dung theo owner. V1 chỉ cho phép đọc nội dung cuộc họp do chính tài khoản sở hữu; admin không đọc được nội dung của owner khác.

Custom role có thể được tạo và gán các permission key đã biết, nhưng role tùy chỉnh không tự động có quyền admin hoặc entitlement bypass. Không cho lưu key lạ từ DB/UI.

## Danh mục permission key đề xuất

| Key                          | Ý nghĩa                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `dashboard.usage.read.own`   | Xem mức sử dụng của chính tài khoản.                                                                         |
| `dashboard.usage.read.all`   | Xem tổng mức sử dụng toàn hệ thống trong khoảng thời gian chọn.                                              |
| `meetings.list.own`          | Liệt kê cuộc họp của chính tài khoản.                                                                        |
| `meetings.list.all`          | Liệt kê metadata cuộc họp toàn hệ thống.                                                                     |
| `meetings.metadata.read.own` | Xem metadata cuộc họp thuộc tài khoản hiện tại.                                                              |
| `meetings.metadata.read.all` | Xem metadata cuộc họp toàn hệ thống. Metadata không gồm nội dung hoặc URL tham gia nguyên dạng.              |
| `meetings.content.read.own`  | Xem phụ đề, bản dịch và biên bản của cuộc họp thuộc tài khoản hiện tại.                                      |
| `meetings.content.read.all`  | Không được cấp trong V1; admin cũng không đọc nội dung meeting của owner khác.                               |
| `users.read`                 | Xem danh sách/hồ sơ người dùng theo các trường được phép.                                                    |
| `users.create`               | Tạo người dùng hoặc mời tài khoản theo luồng được hỗ trợ. Đăng ký Google công khai vẫn mặc định role `user`. |
| `users.assign_role`          | Gán role cho người dùng; không cho tự nâng quyền vượt quyền của người gán.                                   |
| `roles.manage`               | Tạo, sửa và xóa role tùy chỉnh; không áp dụng cho role hệ thống.                                             |
| `user.manage`                | Đổi tên hiển thị, khóa/mở khóa và xóa mềm tài khoản; không bao gồm đọc hồ sơ hoặc đổi vai trò.               |

Các permission cần được giữ trong code catalog (không nhận key tùy ý từ client/DB). Nếu thêm key mới, cần kiểm tra server-side và test nhánh bị từ chối.

## Ma trận role × quyền

Ma trận này mô tả quyền trong catalog/seed hiện hành và được kiểm thử đối chiếu với code/DB. `user.manage` chỉ được seed mặc định cho role hệ thống `admin`; việc thêm key không tự cấp quyền cho role `user` hoặc role tùy chỉnh.

| Permission/capability                              | `user` mặc định                                       | `admin` hệ thống                                         | Role tùy chỉnh                   |
| -------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------- | -------------------------------- |
| `dashboard.usage.read.own`                         | Có                                                    | Có                                                       | Chỉ khi được gán                 |
| `dashboard.usage.read.all`                         | Không                                                 | Có                                                       | Chỉ khi được gán                 |
| `meetings.list.own` / `meetings.metadata.read.own` | Có                                                    | Có                                                       | Chỉ khi được gán                 |
| `meetings.list.all` / `meetings.metadata.read.all` | Không                                                 | Có                                                       | Chỉ khi được gán                 |
| `meetings.content.read.own`                        | Có, theo entitlement tương ứng                        | Có trên meeting của chính admin                          | Chỉ trong scope own khi được gán |
| `meetings.content.read.all`                        | Không                                                 | **Không**                                                | Không được cấp trong V1          |
| `users.read`, `users.create`                       | Không mặc định; permission của `user` có thể cấu hình | Có                                                       | Chỉ khi được cấp rõ ràng         |
| `users.assign_role`, `roles.manage`                | Không mặc định; permission của `user` có thể cấu hình | Có; quyền role admin là bất biến                         | Có thể được gán tường minh       |
| `user.manage`                                      | Không                                                 | Có                                                       | Chỉ khi được cấp tường minh      |
| Feature entitlement của gói                        | Áp dụng theo gói/override                             | Bypass mọi quota/feature phía server; usage vẫn ghi nhận | Áp dụng theo gói/override        |
| Xóa role hệ thống `user/admin`                     | Không                                                 | Không                                                    | Không                            |

Role `user` bắt đầu với quyền đọc Dashboard/cuộc họp của mình; admin có thể thay đổi permission của role này. Role `admin` có mọi quyền quản trị và entitlement sản phẩm, không được sửa/xóa. Entitlement bypass không mở rộng quyền đọc dữ liệu: admin chỉ đọc nội dung meeting của chính mình.

## Quản lý tài khoản — catalog và hợp đồng

Issue #3 chốt hợp đồng; issue #4 bổ sung `user.manage` vào catalog phiên bản 2 và migration/seed. Thay đổi này chỉ lưu trạng thái và quyền trong DB; không tự triển khai enforcement trong API hoặc luồng đăng nhập.

- `users.read` cho phép đọc danh sách/hồ sơ theo allowlist; quyền này không cho phép sửa tài khoản.
- Theo hợp đồng đã duyệt, `user.manage` là quyền riêng để đổi tên hiển thị, khóa/mở khóa và xóa mềm tài khoản. Role hệ thống `admin` nhận quyền này theo mặc định; role tùy chỉnh chỉ có quyền nếu được cấp tường minh theo quy tắc delegation. Role `user` không có quyền này mặc định.
- `user.manage` không bao gồm `users.read`, `users.assign_role`, đổi email, đổi role hoặc thay đổi subscription/gói cước. Mỗi API kiểm tra permission phù hợp ở server; ẩn nút trên client không phải kiểm soát truy cập.
- Xóa mềm giữ nguyên user và dữ liệu liên quan, chặn đăng nhập và không có luồng khôi phục trong V1. Các thao tác quản lý trên tài khoản đã xóa mềm bị từ chối.

### Hợp đồng API dùng chung

Các schema strict cho tham số, request, response và lỗi được định nghĩa trong [`@lst/protocol`](../../packages/protocol/src/auth.ts). Chi tiết tài khoản dùng `AdminUserDetailResponseSchema`: `user` gồm `id`, `name` (có thể `null`), `email`, `role` (`id`, `key`, `name`), `plan` (`code`, `name`) hoặc `null` nếu không có gói active, `status` (`active`, `locked`, `deleted`) và `createdAt` dạng ISO datetime. Không thay `plan: null` bằng gói mặc định hoặc dữ liệu suy diễn.

Tham số target dùng `AdminUserIdParamsSchema`; thao tác trạng thái dùng `AdminUserAccountStateRequestSchema` với `lock`, `unlock` hoặc `soft_delete`. Thành công trả `AdminUserAccountStateResponseSchema`: `ok: true` và `changed` cho biết có đổi trạng thái hay là no-op. Khóa tài khoản đã khóa và mở khóa tài khoản đang active là no-op (`changed: false`); target đã deleted bị từ chối (`account_deleted`), kể cả khi lặp soft-delete. Các object từ chối field không thuộc contract.

`AdminUserAccountErrorSchema` giới hạn mã lỗi ổn định. Mapping HTTP đã chốt: `400 invalid_input`; `401 unauthorized`; `403 permission_denied` hoặc `self_action_denied`; `404 not_found`; `409 last_admin_required` hoặc `account_deleted`. `account_unavailable` dùng chung khi đăng nhập/xác thực phiên của tài khoản locked hoặc deleted; không phân biệt hai trạng thái trong response đăng nhập.

## Quy tắc gán và sửa role

- Khi tạo user qua đăng ký Google, gán role hệ thống `user` ở server. User đầu tiên được nâng thành admin bằng thao tác thủ công trực tiếp trong DB; V1 không có bootstrap UI.
- Role có thể nhận `roles.manage` và `users.assign_role`. Role mới mặc định deny. Key phải nằm trong catalog; không cho gán key tùy ý.
- Role `admin` có `systemKey=admin`, full permission cố định, không thể đổi tên, xóa hoặc chỉnh permission. Role `user` có `systemKey=user`, không thể xóa/đổi key; permission được cấu hình theo yêu cầu.
- Chỉ actor có `users.assign_role` được đổi role người dùng. Không tự nâng role của chính mình. Actor chỉ được gán role có các permission nằm trong tập quyền mà actor đang có.
- Chỉ actor đang có một permission mới được cấp permission đó cho role/người khác. Người có `roles.manage` chỉ cấu hình được các permission họ có quyền cấp.
- Admin có thể xóa role tùy chỉnh sau khi toàn bộ user đã được chuyển/reassign sang role khác.
- Không cho demote, vô hiệu hóa hoặc xóa admin cuối cùng. Kiểm tra và cập nhật trong transaction có khóa/điều kiện chống race; cần luôn còn ít nhất một admin đủ quyền quản trị role.
- Quyền của role được resolve phía server trên mỗi request hoặc qua cache có invalidation. Từ chối mặc định khi role/quyền không tồn tại hoặc dữ liệu permission sai kiểu.
- `admin` bypass entitlement chỉ trong resolver server-side. Từng endpoint/job/WS vẫn gọi `requireFeature`/`requireQuota` với effective entitlement của actor. Custom role không được hưởng bypass.

## Scope và bảo vệ nội dung cuộc họp

- Mọi truy vấn `own` thêm điều kiện `meetings.owner_id = actingUser.id` trong truy vấn DB; không lọc sau khi đã tải toàn bộ dữ liệu.
- `all` chỉ được dùng sau khi server kiểm tra permission phù hợp.
- Metadata allowlist gồm ID, tiêu đề, nền tảng, trạng thái, thời điểm bắt đầu/kết thúc và số lượng phụ đề. Không trả `segments.text`, `segment_translations.text`, `summaries.minutes`, mã truy cập hoặc URL tham gia nguyên dạng cho metadata-only admin.
- User và admin chỉ đọc nội dung cuộc họp của chính mình theo permission và entitlement tương ứng. Mọi yêu cầu đọc nội dung của owner khác bị từ chối.
- Public viewer chỉ trả nội dung sau khi xác thực mã truy cập riêng của meeting và kiểm tra trạng thái share/entitlement phía server. Không ghi mã truy cập vào audit/log.
- Audit lần đọc được phép và lần từ chối cross-owner, chỉ ghi actor ID, meeting ID, action, thời điểm và reason code. Không ghi nội dung, email, mã truy cập, token hoặc URL nhạy cảm.

## Bắt buộc kiểm thử

- Tài khoản mới nhận `user`; client không thể tự đặt `admin`.
- `user` không đọc metadata/content của user khác; role thiếu permission bị từ chối ở API, không chỉ ẩn menu.
- Admin đọc metadata toàn hệ thống được; đọc nội dung meeting của mình được theo quyền; đọc nội dung của owner khác luôn bị từ chối và được audit.
- Admin bypass feature/quota qua server resolver; user và custom role vẫn bị chặn nếu entitlement thiếu/hết hạn mức.
- Không sửa/xóa role hệ thống; không tạo trạng thái không còn admin cuối cùng kể cả hai request đồng thời.
- Không thể self-assign role/quyền vượt mức delegation; role mới mặc định deny.
