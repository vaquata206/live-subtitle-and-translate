# Kiến trúc và quy ước code web

Áp dụng bắt buộc khi xây dựng, cập nhật hoặc refactor màn hình và code web: code mới và phần liên quan được thay đổi phải theo quy ước này. Chuyển code cũ trong phạm vi công việc từng bước; không đổi hàng loạt code không liên quan. Các quy tắc server, quyền truy cập, i18n và accessibility trong [apps/web/AGENTS.md](../apps/web/AGENTS.md) vẫn bắt buộc.

Tài liệu này là nguồn chi tiết cho kiến trúc và giao diện web. Quy tắc ngắn, bắt buộc của agent nằm trong `AGENTS.md` và `apps/web/AGENTS.md`; nếu cùng chủ đề xuất hiện ở nhiều nơi, quy tắc vùng gần nhất và cụ thể nhất thắng, đồng thời không được thay đổi ngữ nghĩa. Không giữ hai bản quy tắc khác nhau; khi thay đổi quy tắc nền, cập nhật tài liệu này và phần liên kết/linh hoạt trong `AGENTS.md`.

## Bắt buộc trước khi viết code

Agent phải thực hiện checklist sau cho mọi thay đổi web:

1. Đọc `AGENTS.md`, `apps/web/AGENTS.md`, tài liệu này và code/test lân cận trước khi viết.
2. Xác định route, component, hook, API client và route handler server liên quan.
3. Xác nhận `/app` là baseline visual cho header, padding, typography, màu, border, radius, shadow, loading và feedback.
4. Phân biệt luồng đọc, luồng ghi, validation, entitlement/permission và trạng thái UI trước khi tạo file.
5. Không gom UI, state, fetch, mutation, dialog và CSS behavior trong một component dài.
6. Không dùng `fetch()` trực tiếp trong JSX hoặc component điều phối khi đã có API client/hook của route.
7. Không thêm đường dẫn mới, query string, request body, response hoặc error code ngoài schema/protocol đã thống nhất mà không cập nhật tài liệu và test.
8. Chạy lint, typecheck và test phù hợp; thêm regression test cho bug hoặc behavior mới.

Không tuân thủ checklist không được xem là hoàn tất công việc.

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

Luồng đọc:

```text
UI/component
  -> route _hooks/use-ten-chuc-nang.ts
  -> route _lib/ten-chuc-nang-api.ts
  -> src/app/api/<resource>/route.ts
  -> authorization + zod + database
  -> response
  -> hook state
  -> UI loading/empty/error/result
```

Luồng ghi:

```text
Form/dialog component
  -> route hook mutation
  -> route API client
  -> src/app/api/<resource>/route.ts
  -> requireFeature/requireQuota/requirePermission
  -> zod validation
  -> transaction
  -> audit
  -> refresh/query result
  -> loading completion + success/error toast
```

Ví dụ đối với vai trò và người dùng:

```text
app/app/admin/roles/
├── page.tsx
├── loading.tsx
├── _components/
│   ├── admin-roles.tsx
│   ├── role-dialog.tsx
│   └── delete-role-dialog.tsx
├── _hooks/
│   └── use-admin-roles.ts
└── _lib/
    ├── admin-roles-api.ts
    ├── admin-roles-model.ts
    └── admin-roles-types.ts
```

Không tạo thư mục trống; có thể nhóm component theo chức năng trong `_components/` và đặt CSS Module cạnh component sử dụng. Các file đặc biệt của App Router và CSS Module dành riêng cho chính `page.tsx` hoặc `layout.tsx` có thể đặt cạnh entry point. Thư mục bắt đầu bằng `_` không được App Router đưa vào URL, nhưng **không phải ranh giới bảo mật**.

Browser API client có thể dùng `requestJson` từ `apps/web/src/lib/api-client.ts` cho endpoint trả JSON: truyền dữ liệu qua `json`, các tùy chọn `fetch` (bao gồm `signal`) vẫn được giữ nguyên. Lỗi HTTP là `ApiError` với `status` và `code`; lỗi mạng, hủy request và JSON thành công không hợp lệ được chuyển tiếp. Kiểu generic chỉ hỗ trợ TypeScript, không validate dữ liệu runtime; dùng schema protocol khi cần kiểm tra response. Các endpoint stream hoặc phản hồi không có JSON giữ cách xử lý riêng.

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
└── admin/
    └── roles/          # /app/admin/roles
```

## Trách nhiệm file bắt buộc

| File/folder               | Trách nhiệm bắt buộc                                                            | Không được chứa                                                |
| ------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `page.tsx`                | Entry route, truyền props/server data hợp lệ, render layout/component điều phối | Fetch client, database, mutation chi tiết, UI lớn              |
| `loading.tsx`             | Skeleton bám layout route và hỗ trợ screen reader/reduced-motion                | Sidebar/header mới, API call                                   |
| `_components/*.tsx`       | Rendering, event handler, dialog, form và trạng thái trình bày                  | Database, server-only module, fetch trùng lặp, nghiệp vụ thuần |
| `_hooks/use-*.ts`         | State, loading, effects, abort, mutation, refresh và mapping trạng thái         | JSX, database, entitlement decision                            |
| `_lib/*-api.ts`           | Browser fetch, headers, parse/throw response, endpoint URL                      | Server authorization, database, React state                    |
| `_lib/*-model.ts`         | Pure filter/format/validation/query building                                    | Fetch, DOM API, React state                                    |
| `src/app/api/**/route.ts` | Auth, entitlement/permission, zod, database, transaction, audit                 | Render React/UI                                                |
| `packages/ui`             | Shared primitive and design token component                                     | Route/domain-specific copy or database                         |

- Một component điều phối không nên vượt quá khoảng 300 dòng; nếu dài hơn hoặc chứa nhiều nhóm trách nhiệm, bắt buộc tách `_components`, `_hooks`, `_lib`.
- Route entry không được đổi URL hay tổ chức thư mục chỉ để che khuất code dài; thay đổi URL phải tách route con theo đúng cấu trúc và cập nhật navigation/test.
- Không tạo thư mục hoặc file trống. Không để `admin/page.tsx` trùng chức năng chỉ để redirect nếu đã có route con hợp lệ; URL chính là một nguồn duy nhất.
- CSS Module đặt cạnh component sử dụng; CSS Module của entry chỉ dành cho `page.tsx`/`layout.tsx`.

Khi cập nhật màn hình con, đặt code riêng vào thư mục `_components/`, `_hooks/` hoặc `_lib/` của route con; giữ code chỉ dùng chung trong workspace tại phạm vi workspace. Không di chuyển `page.tsx`, `layout.tsx`, `route.ts` hoặc thay đổi URL chỉ để tổ chức lại code.

Đưa logic dùng chung giữa các route web không có phạm vi layout phù hợp vào `apps/web/src/lib`. UI dùng chung xây dựng trong `packages/ui`; logic domain dùng chung giữa các ứng dụng đưa vào `packages/core` khi đáp ứng các quy tắc dependency và tính isomorphic của repository. Tái sử dụng component, hook và hàm đã có; chỉ trừu tượng hóa lên phạm vi rộng hơn khi có ranh giới và nhu cầu rõ ràng.

Không gian làm việc dùng chung sidebar thu gọn trên desktop và drawer trên điện thoại. Thanh tiêu đề và nội dung nằm trong cùng khung inset, dùng khoảng đệm ngang cố định; trên desktop chỉ vùng nội dung cuộn, trên điện thoại khung trải sát màn hình. Thanh tiêu đề đặt đăng xuất trong menu tài khoản. Liên kết bỏ qua điều hướng đưa người dùng bàn phím đến nội dung trang. Trang tổng quan hiển thị kỳ báo cáo và số liệu riêng với hạn mức gói theo tháng của tài khoản; không so sánh hạn mức đó với số liệu của kỳ hoặc phạm vi khác. Bảng hiển thị tối đa bốn cuộc họp đang diễn ra từ API metadata có kiểm tra quyền và có nút làm mới thủ công, không tự cập nhật theo thời gian thực. Trạng thái tải, lỗi và quyền truy cập vẫn phải được thể hiện rõ, không thay thế kiểm tra quyền ở máy chủ.

## Chuẩn giao diện của workspace

Màn `/app` là baseline visual cho workspace: dùng cùng shell, topbar, vùng nội dung cuộn, typography tiêu đề, khoảng đệm ngang, màu, border, radius và độ tương phản. Màn con không tự tạo một header hoặc lớp padding ngoài shell khác với `/app`; các màn mới phải kế thừa shell này.

- Cỡ tiêu đề trang: `clamp(1.65rem, 2.2vw, 2.1rem)`, `letter-spacing: -0.035em`, `line-height: 1.15`.
- Mô tả tiêu đề: font `0.875rem`, line-height `1.5`, màu `muted-foreground`.
- Row và control dùng chiều cao cố định theo pattern hiện có; không thay đổi chiều cao row khi lọc kết quả.
- Trên desktop vùng nội dung cuộn độc lập trong shell; không cuộn toàn bộ sidebar/header.
- Thư viện UI dùng token và component trong `packages/ui`; không thêm màu, border-radius hoặc shadow mới chỉ tồn tại trong một màn.

Trong `/app`, `_components/shell/app-shell.tsx` điều phối layout; `_hooks/use-app-navigation.ts` quản lý sidebar, drawer và focus, còn `_components/shell/account-menu.tsx` quản lý menu tài khoản. `_components/dashboard/dashboard.tsx` dùng `_hooks/use-dashboard-metrics.ts` cho trạng thái và yêu cầu số liệu, với `_lib/dashboard-metrics-model.ts` xây dựng kỳ truy vấn và kiểm tra đầu vào. Khi đổi kỳ hoặc thử lại, yêu cầu cũ được hủy và kết quả chỉ áp dụng cho kỳ tương ứng; lỗi tải được hiển thị để người dùng thử lại.

Khi chuyển trang trong workspace, `loading.tsx` cung cấp skeleton theo bố cục của từng route bên trong layout dùng chung, không thay sidebar hoặc header. Menu thể hiện liên kết đang chuyển ngay khi Next.js báo trạng thái chờ; `aria-current` chỉ theo URL đã xác nhận. Khi đổi kỳ báo cáo, lọc hoặc phân trang cuộc họp, giữ kết quả trước đó cùng kỳ hoặc số trang thực tế, làm mờ và thông báo đang cập nhật; không dùng lại dữ liệu cũ sau lỗi hoặc từ chối quyền. Các skeleton và chuyển động phải hỗ trợ trình đọc màn hình và `prefers-reduced-motion`.

Mọi trạng thái đang tải phải có spinner hoặc skeleton nhìn thấy được; không chỉ hiển thị dòng chữ. Kèm thông báo trạng thái cho trình đọc màn hình, giữ bố cục ổn định và tôn trọng `prefers-reduced-motion`.

## Phản hồi thay đổi dữ liệu

- Mọi mutation (tạo, sửa, xóa, gán vai trò hoặc thay đổi dữ liệu khác) phải hiển thị trạng thái đang xử lý ngay trên control và hàng liên quan; khóa thao tác trùng lặp trong thời gian chờ.
- Dùng `AlertDialog` cho thao tác phá hủy hoặc khó hoàn tác và `Dialog` cho form modal. Không dùng `window.confirm`, `window.alert`, native `<dialog>` hoặc custom overlay.
- Với xác nhận xóa thông thường, dùng `ConfirmationDialog` từ `@lst/ui/components/confirmation-dialog`: truyền trạng thái mở/đang xử lý, nội dung, nhãn và callback. Callback xác nhận trả `true` sau thành công, hoặc thông báo lỗi và trả `false` để giữ dialog mở; dialog ngăn đóng và gửi trùng khi đang xử lý.
- Kết quả mutation thành công hoặc thất bại được hiển thị bằng Sonner thông qua `@lst/ui/components/sonner`; tự đóng sau 3.5 giây, có nút đóng, enter/leave animation của Sonner và `prefers-reduced-motion`. Không tự triển khai UI hoặc timer toast riêng.
- Toast thành công dùng role `status`/`aria-live="polite"`; lỗi dùng role `alert`/`aria-live="assertive"`. Tên thông báo ngắn, dùng động từ hành động đã hoàn tất, không hiển thị dữ liệu nhạy cảm.
- Loading, toast và dialog dùng cùng pattern chuyển động và token thiết kế của màn `/app`; không làm layout dịch chuyển hoặc kéo dài row khi kết quả thay đổi.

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

### Wrapper xác thực, quyền và dữ liệu API

`withWebAuth` hỗ trợ cấu hình theo từng route để xác thực, kiểm tra permission cố định và parse `params`, `query`, `body` trước khi handler chạy. Ví dụ:

```ts
withWebAuth(
  {
    permission: 'roles.manage',
    params: RoleIdParamsSchema,
    body: UpdateRoleSchema,
    order: ['permission', 'params', 'body'],
  },
  async (_request, _actor, { admin, params, body }) => {
    // Permission và input đã được kiểm tra; giữ nghiệp vụ và transaction tại handler.
  },
);
```

Xác thực luôn chạy trước; sau đó wrapper chạy các check được cấu hình theo `order`, rồi chạy các check còn lại theo thứ tự mặc định `permission`, `params`, `query`, `body`. Chỉ check có khai báo mới được thực hiện. Permission cố định dùng helper admin hiện có và handler nhận `admin` gồm actor, database và permission set. Schema dùng `safeParse`; params lấy từ Next.js route context, query chuyển từ URL search params thành object, body đọc JSON. Thiếu quyền trả response từ helper (403), body JSON sai hoặc schema không hợp lệ trả `{ error: 'invalid_input' }` với status 400; handler không được gọi.

Giữ nguyên thứ tự kiểm tra cũ khi cấu hình `order`, vì thứ tự đó có thể quyết định lỗi API quan sát được. Các quyền phụ thuộc query/scope, ownership/tài nguyên, entitlement, audit từ chối, transaction và quy tắc nghiệp vụ tiếp tục ở handler; không khai báo một permission chung thay cho các quyết định đó. Overload auth-only cũ vẫn phù hợp route không có permission/input bổ sung.
