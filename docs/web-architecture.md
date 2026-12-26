# Kiến trúc và quy ước code web

Áp dụng bắt buộc khi xây dựng, cập nhật hoặc refactor màn hình và code web: code mới và phần liên quan được thay đổi phải theo quy ước này. Chuyển code cũ trong phạm vi công việc từng bước; không đổi hàng loạt code không liên quan. Các quy tắc server, quyền truy cập, i18n và accessibility trong [apps/web/AGENTS.md](../apps/web/AGENTS.md) vẫn bắt buộc.

## Đặt tên

| Loại                          | Quy ước tên file                                  | Ví dụ symbol           |
| ----------------------------- | ------------------------------------------------- | ---------------------- |
| Component                     | `ten-chuc-nang.tsx`                               | `ViewerDetails`        |
| React hook                    | `use-ten-chuc-nang.ts` (hoặc `.tsx` nếu có JSX)   | `useViewerStream`      |
| Xử lý dữ liệu/nghiệp vụ thuần | `ten-chuc-nang-model.ts`                          | `buildTimeline`        |
| Gọi API từ trình duyệt        | `ten-chuc-nang-api-client.ts`                     | `openSharedMeeting`    |
| Kiểu dữ liệu                  | `ten-chuc-nang-types.ts`                          | `SharedContent`        |
| CSS Module                    | Cùng tên component, `ten-chuc-nang.module.css`    | `dashboard.module.css` |
| Unit test / E2E               | `ten-chuc-nang.test.ts` / `ten-chuc-nang.spec.ts` | —                      |

File và thư mục dùng **kebab-case**; component và type dùng **PascalCase**; function, biến và hook dùng **camelCase**. Chọn tên theo trách nhiệm, tránh những tên chung như `utils.ts` khi có tên cụ thể hơn. Các quy ước này do dự án chọn, không phải yêu cầu bắt buộc của Next.js.

Giữ nguyên các tên đặc biệt của App Router như `page.tsx`, `layout.tsx`, `loading.tsx`, `error.tsx`, `not-found.tsx` và `route.ts`. Không đổi tên các file này theo mẫu thông thường.

## Bố trí theo phạm vi sử dụng

Đặt code gần nơi sử dụng và tách theo trách nhiệm. Component, hook, API client, model và type riêng của một route hoặc một nhóm route dùng chung layout phải nằm trong các thư mục riêng tương ứng bên trong phạm vi đó:

```text
app/m/[slug]/
├── page.tsx
├── _components/        # giao diện và component điều phối
├── _hooks/             # state, effect và kết nối phía client
└── _lib/               # API client, model thuần và type của route
```

Không tạo thư mục trống; có thể nhóm component theo chức năng trong `_components/` và đặt CSS Module cạnh component sử dụng. Các file đặc biệt của App Router và CSS Module dành riêng cho chính `page.tsx` hoặc `layout.tsx` có thể đặt cạnh entry point. Thư mục bắt đầu bằng `_` không được App Router đưa vào URL, nhưng **không phải ranh giới bảo mật**.

Ví dụ thực tế cho workspace `/app`:

```text
app/app/
├── layout.tsx, page.tsx, page.module.css
├── _components/
│   ├── shell/          # layout dùng chung, menu tài khoản và CSS
│   └── dashboard/      # trang tổng quan, cuộc họp, extension và CSS
├── _hooks/             # điều hướng và trạng thái số liệu
├── _lib/               # model kỳ báo cáo
├── meetings/           # /app/meetings
├── plan/               # /app/plan
└── admin/              # /app/admin
```

Khi cập nhật màn hình con, đặt code riêng vào thư mục `_components/`, `_hooks/` hoặc `_lib/` của route con; giữ code chỉ dùng chung trong workspace tại phạm vi workspace. Không di chuyển `page.tsx`, `layout.tsx`, `route.ts` hoặc thay đổi URL chỉ để tổ chức lại code.

Đưa logic dùng chung giữa các route web không có phạm vi layout phù hợp vào `apps/web/src/lib`. UI dùng chung xây dựng trong `packages/ui`; logic domain dùng chung giữa các ứng dụng đưa vào `packages/core` khi đáp ứng các quy tắc dependency và tính isomorphic của repository. Tái sử dụng component, hook và hàm đã có; chỉ trừu tượng hóa lên phạm vi rộng hơn khi có ranh giới và nhu cầu rõ ràng.

Không gian làm việc dùng chung sidebar thu gọn trên desktop và drawer trên điện thoại. Thanh tiêu đề và nội dung nằm trong cùng khung inset, dùng khoảng đệm ngang cố định; trên desktop chỉ vùng nội dung cuộn, trên điện thoại khung trải sát màn hình. Thanh tiêu đề đặt đăng xuất trong menu tài khoản. Liên kết bỏ qua điều hướng đưa người dùng bàn phím đến nội dung trang. Trang tổng quan hiển thị kỳ báo cáo và số liệu riêng với hạn mức gói theo tháng của tài khoản; không so sánh hạn mức đó với số liệu của kỳ hoặc phạm vi khác. Bảng hiển thị tối đa bốn cuộc họp đang diễn ra từ API metadata có kiểm tra quyền và có nút làm mới thủ công, không tự cập nhật theo thời gian thực. Trạng thái tải, lỗi và quyền truy cập vẫn phải được thể hiện rõ, không thay thế kiểm tra quyền ở máy chủ.

Trong `/app`, `_components/shell/app-shell.tsx` điều phối layout; `_hooks/use-app-navigation.ts` quản lý sidebar, drawer và focus, còn `_components/shell/account-menu.tsx` quản lý menu tài khoản. `_components/dashboard/dashboard.tsx` dùng `_hooks/use-dashboard-metrics.ts` cho trạng thái và yêu cầu số liệu, với `_lib/dashboard-metrics-model.ts` xây dựng kỳ truy vấn và kiểm tra đầu vào. Khi đổi kỳ hoặc thử lại, yêu cầu cũ được hủy và kết quả chỉ áp dụng cho kỳ tương ứng; lỗi tải được hiển thị để người dùng thử lại.

Khi chuyển trang trong workspace, `loading.tsx` cung cấp skeleton theo bố cục của từng route bên trong layout dùng chung, không thay sidebar hoặc header. Menu thể hiện liên kết đang chuyển ngay khi Next.js báo trạng thái chờ; `aria-current` chỉ theo URL đã xác nhận. Khi đổi kỳ báo cáo, lọc hoặc phân trang cuộc họp, giữ kết quả trước đó cùng kỳ hoặc số trang thực tế, làm mờ và thông báo đang cập nhật; không dùng lại dữ liệu cũ sau lỗi hoặc từ chối quyền. Các skeleton và chuyển động phải hỗ trợ trình đọc màn hình và `prefers-reduced-motion`.

Thẻ gói ở cuối sidebar hiển thị tên gói đăng ký active/trialing và liên kết đến **Gói và quyền**; khi thu gọn, biểu tượng giữ nhãn và tooltip tên gói, và thẻ được ẩn khi đang ở trang chi tiết. Vai trò được đặt thứ yếu trong khu vực tài khoản trên header và menu tài khoản trên điện thoại. Trang chi tiết nhóm trạng thái tính năng, hạn mức và danh sách model theo entitlement hiệu lực; ma trận quyền phân biệt rõ phạm vi của mình, toàn hệ thống và quyền không có phạm vi. Quyền lợi có thể khác cấu hình gói do override hoặc vai trò; quyền tiếp tục được kiểm tra trên máy chủ. Khi không có gói đăng ký, giao diện hiển thị rõ trạng thái đó; nếu không xác định được vai trò thì khu vực tài khoản ghi rõ, còn trang chi tiết báo lỗi khi không xác định được vai trò hoặc quyền lợi thay vì đoán. Bảng giá trên trang giới thiệu chỉ để tham khảo và thao tác mua chưa khả dụng.

## Trách nhiệm và ranh giới

- `page.tsx` và `route.ts` là điểm vào Next.js; giữ UI, state và xử lý dữ liệu có trách nhiệm riêng. Component điều phối có thể gọi hook, nhưng không gom kết nối, xử lý dữ liệu và toàn bộ giao diện vào cùng một file.
- Ưu tiên Server Components; dùng `"use client"` cho ranh giới cần tương tác/browser API. Module được import vào client không được phụ thuộc vào `@lst/db`, secrets hay code chỉ chạy trên server.
- API client chỉ thực hiện yêu cầu từ trình duyệt, không thay thế `route.ts` trên server. PIN, entitlement và quyền xem phải được server xác thực; client chỉ hiển thị trạng thái.
- Kiểu TypeScript và ép kiểu không kiểm tra dữ liệu mạng lúc chạy. Tuân theo schema zod từ `@lst/protocol` tại trust boundary; khi thay đổi protocol phải giữ tương thích phiên bản và thêm test tương ứng.
- Nợ kỹ thuật hiện tại: viewer vẫn ép kiểu response nội dung sang `SharedContent` mà chưa kiểm tra schema lúc chạy. Không xem kiểu này là xác thực dữ liệu; khi bổ sung schema cần giữ tương thích và kiểm thử response hợp lệ/không hợp lệ.
- State chia sẻ cần một nguồn quản lý rõ ràng. Với viewer, `_hooks/use-viewer-stream.ts` quản lý snapshot và SSE; `_hooks/use-viewer-timeline.ts` giữ bộ lọc và trạng thái theo dõi bên ngoài panel có thể remount. Quy trình vào viewer và phiên đang xem là hai trạng thái khác nhau.
- Unit test đặt trong `apps/web/tests/**/*.test.ts`; Playwright E2E đặt trong `apps/web/e2e/*.spec.ts`, chỉ dùng dữ liệu giả. Test các hành vi và ranh giới bị thay đổi, bao gồm đường từ chối quyền khi có liên quan.
- Cấu hình TypeScript cho E2E nằm trong `apps/web/e2e/tsconfig.json`; chạy `corepack pnpm --filter @lst/web test:e2e:typecheck` để kiểm tra cả cấu hình Playwright.
