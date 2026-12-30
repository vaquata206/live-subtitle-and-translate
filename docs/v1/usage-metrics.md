# Định nghĩa mức sử dụng V1

**Trạng thái:** contract theo quyết định V1. Không hiển thị số liệu mẫu.

Phạm vi xây dựng nguồn STT/LLM managed phía server chưa được chốt; chưa lập issue writer usage
cho đến khi có quyết định về nguồn dữ liệu này.

## Chỉ số Dashboard

| Chỉ số          | Định nghĩa đề xuất                                                                                                                          | Nguồn/đơn vị                                                                                                                                           | Ghi nhận                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| **Phút STT**    | Tổng số giây thực tế được xử lý cho STT trong khoảng chọn, chia 60 để hiển thị phút. Không làm tròn từng phiên; giữ chính xác tổng giây.    | Event `ai.managed_stt_seconds`; `qty` là giây. Nguồn là luồng STT managed phía realtime. STT local không tính vì server không có dữ liệu đáng tin cậy. | Ghi theo session/interval ổn định sau khi xác nhận xử lý; retry cùng source key không cộng trùng. |
| **Token LLM**   | Tổng `total_tokens` do provider trả về cho các lời gọi thành công trong khoảng chọn. Không tự ước lượng khi thiếu trường này.               | Event `ai.managed_llm_tokens`; `qty` là token nguyên; nguồn là response provider phía server/worker.                                                   | Ghi sau response thành công với invocation ID ổn định để retry không cộng trùng.                  |
| **Số cuộc họp** | Số meeting duy nhất có `started_at` trong `[start, end)`. Bao gồm meeting live và đã kết thúc; đếm theo ID, không theo trạng thái hiện tại. | Bảng `meetings`, `COUNT(DISTINCT id)` theo `started_at`.                                                                                               | Ghi `started_at` một lần khi meeting bắt đầu; resume/retry dùng cùng meeting ID.                  |

## Phạm vi và quyền xem

- **User:** tổng hợp usage và meeting của chính mình. Mọi query phải giới hạn `user_id`/`owner_id` phía server.
- **Admin:** tổng hợp toàn hệ thống trong khoảng chọn, theo quyền đã định. Admin bypass quota khi dùng feature nhưng vẫn được ghi nhận mức dùng để theo dõi hoạt động.
- **Role tùy chỉnh:** không tự được xem dữ liệu toàn hệ thống; phải có permission `dashboard.usage.read.all`/scope tương ứng. Entitlement feature vẫn theo gói.
- Mức sử dụng không cần transcript, bản dịch, biên bản, email hay mã truy cập. Bảng event chỉ ghi user/meeting ID, kind, qty, source event ID và thời gian.

## Kỳ báo cáo và múi giờ

- Giao diện mặc định chọn tháng hiện tại theo múi giờ tài khoản đang xem báo cáo; cho phép chọn khoảng ngày tùy chỉnh.
- Truy vấn luôn dùng khoảng nửa mở `[startInclusive, endExclusive)` để tránh đếm đôi ranh giới.
- Timestamp lưu theo UTC (`timestamptz`). Tháng/ngày được diễn giải theo múi giờ tài khoản rồi chuyển sang UTC trước query; khi hiển thị timestamp sẽ chuyển UTC về múi giờ tài khoản.
- Cần thêm trường timezone cho tài khoản (tên cột đồng bộ convention hiện có); mặc định `UTC`.
- `usage_counters.period` hiện là text dạng ví dụ `YYYY-MM`; chỉ dùng làm rollup/cache cho tháng chuẩn. Khoảng tùy chỉnh phải tổng hợp từ event theo timestamp, không cộng các bucket tháng cắt ngang khoảng chọn.

## Chống ghi trùng và nhất quán

- `usage_events.source_event_key` là nullable để giữ event legacy và có unique index để retry của writer mới không cộng trùng. Event không có key chỉ được dùng cho dữ liệu cũ; writer mới phải cung cấp key.
- Chưa có writer ghi usage của managed STT/LLM. Không suy ra usage từ STT/LLM chạy trong extension; STT local không được tính.
- STT: event lưu số giây thực tế; source key là ID interval ổn định, gắn với session ID và thứ tự/định danh interval. Dùng interval ID thay vì chỉ session ID để có thể ghi nhiều đoạn độc lập trong cùng phiên và retry từng đoạn mà không cộng trùng. Retry cùng interval không cộng trùng; interval mới trong cùng session được tính riêng.
- LLM: chỉ ghi `total_tokens`; source key gắn với logical invocation/job, không chỉ attempt number.
- Cuộc họp: primary key `meetings.id` là đơn vị đếm; resume không tăng meeting count.
- `usage_events` là nguồn sự kiện cho khoảng tùy chỉnh; `usage_counters` là aggregate/cache tháng nếu có. Khi ghi event và counter cần transaction hoặc cơ chế rebuild có thể kiểm tra.
- Metric event chỉ được ghi sau khi hành động tương ứng được chấp nhận/thực hiện. Usage/quota check và việc cập nhật counter phải atomic để hai request đồng thời không vượt quota.
- Cần phép kiểm tra đối soát event ↔ counter, đếm duplicate bị từ chối, và xử lý event đến muộn. Không xóa event để “sửa” số liệu; thêm bút toán điều chỉnh có audit nếu cần.

## Test bắt buộc

- Biên thời gian bắt đầu/kết thúc theo timezone; tháng đổi năm; khoảng ngày qua DST nếu timezone tương lai có DST.
- Meeting resume/duplicate ID chỉ tính một lần; hai meeting khác nhau cùng tiêu đề vẫn đếm hai.
- Retry STT và retry LLM cùng source key chỉ ghi một event; source key khác tạo event mới.
- Khoảng tùy chỉnh cắt ngang tháng trả tổng event chính xác, không cộng trùng rollup tháng.
- User chỉ thấy số của mình; admin thấy tổng toàn hệ thống theo permission; custom role không được tự bypass.
- Tổng giây STT được giữ chính xác qua nhiều session; thiếu `total_tokens` không tạo event token; kiểm thử timezone tài khoản và khoảng nửa mở.

## Xác minh PostgreSQL cho dashboard range (issue #17)

Test guarded giữ toàn bộ fixture synthetic:

- 50.000 usage events, phân bố giữa hai synthetic user và hai metric kind.
- 30.000 meeting rows cộng 5 meeting ranh giới synthetic với `started_at` trước, bằng, trong và bằng `endExclusive`.
- User, event và meeting dùng UUID/email synthetic dưới domain `.example.test`; không có transcript, phút họp, email hay dữ liệu production.
- `ANALYZE` chạy trước `EXPLAIN` cho cả bảng meetings và usage_events.
- Global meeting range yêu cầu planner dùng `meetings_started_status_idx`; global usage range yêu cầu `usage_events_kind_at_idx`.
- Own meeting range yêu cầu `meetings_owner_started_idx`; own usage range được kiểm tra theo `usage_events_kind_at_idx` hoặc `usage_events_user_at_idx`.
- Test đối chiếu số meeting own bằng 2 và end-exclusive loại meeting ở đúng `end`, trong khi all scope yêu cầu permission phía route.

Lệnh guarded:

```sh
corepack pnpm --filter @lst/db test:integration
corepack pnpm --filter @lst/db test:integration:local
corepack pnpm --filter @lst/db test:integration:neon
```

PostgreSQL local yêu cầu `DB_TEST_ADMIN_URL` trỏ tới database loopback tên bắt đầu bằng `test`; Neon yêu cầu branch test rõ ràng qua `NEON_TEST_DATABASE_URL`, `NEON_TEST_BRANCH_ID` và `NEON_PRODUCTION_BRANCH_ID`. Harness tạo/xóa database hoặc reset schema public chỉ trong môi trường guarded.

Trạng thái môi trường hiện tại:

- Docker Desktop daemon và PostgreSQL local không khả dụng trong môi trường kiểm tra.
- Guard local dừng vì thiếu `DB_TEST_ADMIN_URL`.
- Guard Neon dừng ở password authentication cho tài khoản test; không có fixture hoặc dữ liệu production nào bị ghi.
- Không thêm migration hoặc ép planner setting: schema đã có cả global và own range indexes liên quan, và test sẽ giữ nguyên fallback/đường query thực tế để phát hiện hồi quy.
