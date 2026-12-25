# Kiến trúc và quy ước code web

Áp dụng cho code mới và phần code web được thay đổi. Code cũ được chuyển dần khi liên quan đến công việc, không đổi hàng loạt ngoài phạm vi yêu cầu. Các quy tắc server, quyền truy cập, i18n và accessibility trong [apps/web/AGENTS.md](../apps/web/AGENTS.md) vẫn bắt buộc.

## Đặt tên

| Loại                          | Quy ước tên file                                  | Ví dụ symbol        |
| ----------------------------- | ------------------------------------------------- | ------------------- |
| Component                     | `ten-chuc-nang.tsx`                               | `ViewerDetails`     |
| React hook                    | `use-ten-chuc-nang.ts` (hoặc `.tsx` nếu có JSX)   | `useViewerStream`   |
| Xử lý dữ liệu/nghiệp vụ thuần | `ten-chuc-nang-model.ts`                          | `buildTimeline`     |
| Gọi API từ trình duyệt        | `ten-chuc-nang-api-client.ts`                     | `openSharedMeeting` |
| Kiểu dữ liệu                  | `ten-chuc-nang-types.ts`                          | `SharedContent`     |
| Unit test / E2E               | `ten-chuc-nang.test.ts` / `ten-chuc-nang.spec.ts` | —                   |

File và thư mục dùng **kebab-case**; component và type dùng **PascalCase**; function, biến và hook dùng **camelCase**. Chọn tên theo trách nhiệm, tránh những tên chung như `utils.ts` khi có tên cụ thể hơn. Các quy ước này do dự án chọn, không phải yêu cầu bắt buộc của Next.js.

Giữ nguyên các tên đặc biệt của App Router như `page.tsx`, `layout.tsx`, `loading.tsx`, `error.tsx`, `not-found.tsx` và `route.ts`. Không đổi tên các file này theo mẫu thông thường.

## Bố trí theo phạm vi sử dụng

Đặt code gần nơi sử dụng và tách theo trách nhiệm. Với code chỉ dùng trong một route, đặt file không phải route trong các thư mục riêng khi cần:

```text
app/m/[slug]/
├── page.tsx
├── _components/        # giao diện và component điều phối
├── _hooks/             # state, effect và kết nối phía client
└── _lib/               # API client, model thuần và type của route
```

Đây là cấu trúc của viewer, không bắt buộc tạo thư mục trống cho route đơn giản. Thư mục bắt đầu bằng `_` không được App Router đưa vào URL, nhưng **không phải ranh giới bảo mật**.

Đưa logic dùng chung giữa các route web vào `apps/web/src/lib` khi phù hợp. UI dùng chung xây dựng trong `packages/ui`; logic domain dùng chung giữa các ứng dụng đưa vào `packages/core` khi đáp ứng các quy tắc dependency và tính isomorphic của repository. Tái sử dụng component, hook và hàm đã có; chỉ trừu tượng hóa lên phạm vi rộng hơn khi có ranh giới và nhu cầu rõ ràng.

## Trách nhiệm và ranh giới

- `page.tsx` và `route.ts` là điểm vào Next.js; giữ UI, state và xử lý dữ liệu có trách nhiệm riêng. Component điều phối có thể gọi hook, nhưng không gom kết nối, xử lý dữ liệu và toàn bộ giao diện vào cùng một file.
- Ưu tiên Server Components; dùng `"use client"` cho ranh giới cần tương tác/browser API. Module được import vào client không được phụ thuộc vào `@lst/db`, secrets hay code chỉ chạy trên server.
- API client chỉ thực hiện yêu cầu từ trình duyệt, không thay thế `route.ts` trên server. PIN, entitlement và quyền xem phải được server xác thực; client chỉ hiển thị trạng thái.
- Kiểu TypeScript và ép kiểu không kiểm tra dữ liệu mạng lúc chạy. Tuân theo schema zod từ `@lst/protocol` tại trust boundary; khi thay đổi protocol phải giữ tương thích phiên bản và thêm test tương ứng.
- Nợ kỹ thuật hiện tại: viewer vẫn ép kiểu response nội dung sang `SharedContent` mà chưa kiểm tra schema lúc chạy. Không xem kiểu này là xác thực dữ liệu; khi bổ sung schema cần giữ tương thích và kiểm thử response hợp lệ/không hợp lệ.
- State chia sẻ cần một nguồn quản lý rõ ràng. Với viewer, `_hooks/use-viewer-stream.ts` quản lý snapshot và SSE; `_hooks/use-viewer-timeline.ts` giữ bộ lọc và trạng thái theo dõi bên ngoài panel có thể remount. Quy trình vào viewer và phiên đang xem là hai trạng thái khác nhau.
- Unit test đặt trong `apps/web/tests/*.test.ts`; Playwright E2E đặt trong `apps/web/e2e/*.spec.ts`, chỉ dùng dữ liệu giả. Test các hành vi và ranh giới bị thay đổi, bao gồm đường từ chối quyền khi có liên quan.
- Cấu hình TypeScript cho E2E nằm trong `apps/web/e2e/tsconfig.json`; chạy `corepack pnpm --filter @lst/web test:e2e:typecheck` để kiểm tra cả cấu hình Playwright.
