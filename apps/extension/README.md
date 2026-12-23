# Meeting Live Subtitles & Translate (Chrome Extension)

Chrome extension (Manifest V3) hiển thị **phụ đề trực tiếp**, **nhận diện người nói** và **bản dịch song ngữ** cho cuộc họp trên trình duyệt (Google Meet, Microsoft Teams web, Zoom web client) hoặc **bất kỳ tab nào đang phát âm thanh** (YouTube, webinar…). Phụ đề hiển thị trong **Chrome Side Panel**.

## Tính năng

- 🎧 Ghi âm âm thanh của tab hiện tại (`chrome.tabCapture`). Âm thanh vẫn phát ra loa bình thường.
- 📝 Nhận dạng giọng nói realtime bằng **Deepgram** streaming. Có kết quả tạm thời (interim), tự kết nối lại khi mất mạng.
- 🗣️ Nhận diện người nói (diarization). Bấm vào tên `Speaker N` để đổi tên.
- 🌐 Dịch tự động, cắm được nhiều dịch vụ:
  - **Google Translate**: miễn phí, không cần key (endpoint không chính thức, có thể bị giới hạn tần suất).
  - **Chrome built-in AI Translator**: dịch on-device, cần Chrome 138+ và phải tải mô hình trước.
  - **OpenAI**: cần API key, dịch tự nhiên hơn.
- 👀 3 chế độ xem: Song ngữ / Bản gốc / Bản dịch. Có chỉnh cỡ chữ, ẩn/hiện thời gian và giao diện sáng/tối theo hệ thống.
- 💾 Tự động lưu transcript (tối đa 100 phiên gần nhất). Có thể xem lại, sao chép, xuất **TXT** / **SRT** hoặc xoá.
- Các tính năng cục bộ không cần tài khoản; đăng nhập chỉ cần khi chia sẻ cuộc họp lên web.
- 🧾 **Tóm tắt & Biên bản cuộc họp** (tab _Tóm tắt & Biên bản_ trong Side Panel):
  - **Tóm tắt nhanh**: chỉ chạy khi bấm _⚡ Tóm tắt ngay_. Có thể bật _Tự cập nhật_ theo chu kỳ (mặc định tắt). Mỗi lần chỉ xử lý phần transcript mới.
  - **Biên bản**: tóm tắt, thành phần tham dự, nội dung thảo luận, quyết định, công việc cần làm (người phụ trách, thời hạn), vấn đề còn tồn đọng, bước tiếp theo. Mỗi mục có mốc thời gian để đối chiếu transcript.
  - Mẫu: tiêu chuẩn, tóm tắt ngắn, daily stand-up, phỏng vấn/khách hàng, bài giảng/video. Có ô _Yêu cầu thêm_ để ghi chỉ dẫn riêng.
  - **Trang Biên bản** để chỉnh sửa (tự lưu), bấm mốc thời gian để xem đoạn transcript tương ứng.
  - **Xuất DOCX**, tuỳ chọn kèm toàn bộ transcript làm phụ lục.
  - Dịch vụ tóm tắt: **OpenAI hoặc API tương thích OpenAI** (Azure OpenAI, Gemini, Ollama, LM Studio…) hoặc **Gemini Nano** có sẵn trong Chrome (on-device, miễn phí).

## Cài đặt (build từ source)

Yêu cầu: Node.js 22+, Chrome 116+. Chạy các lệnh từ thư mục gốc của repo (xem [README gốc](../../README.md) để cài pnpm):

```powershell
pnpm install
$env:VITE_WEB_APP_URL = "http://localhost:3000"
pnpm --filter @lst/extension build
```

`VITE_WEB_APP_URL` phải là origin public của web app (ví dụ `http://localhost:3000` khi phát triển); biến này được nhúng vào extension lúc build, không phải secret. Sao chép `.env.example` thành `.env.local` ở gốc repo để dùng giá trị localhost; với production, đặt biến thành origin HTTPS thật trước khi build. Biến trong terminal được ưu tiên. Nếu build khi thiếu biến, extension sẽ báo lỗi cấu hình khi đăng nhập. Sau khi đổi biến, build lại extension rồi bấm **Reload** tại `chrome://extensions`.

Trong môi trường web app, cấu hình `AUTH_GOOGLE_EXTENSION_ID` theo ID extension hiển thị tại `chrome://extensions`. Thêm callback server-side `<NEXT_PUBLIC_APP_URL>/api/auth/extension/google/callback` vào **Authorized redirect URIs** của OAuth client trong Google Cloud, giữ cả callback đăng nhập web hiện có. Với `NEXT_PUBLIC_APP_URL=http://localhost:3000`, URI chính xác là `http://localhost:3000/api/auth/extension/google/callback`; production dùng HTTPS. `AUTH_GOOGLE_EXTENSION_ID` được dùng để allowlist callback extension. Ví dụ biến public cho build và server: `VITE_WEB_APP_URL=http://localhost:3000`, `AUTH_GOOGLE_EXTENSION_ID=<extension-id>`.

1. Mở `chrome://extensions`, bật **Developer mode**.
2. Bấm **Load unpacked** và chọn thư mục `apps/extension/dist`.
3. Mở **Cài đặt** của extension (chuột phải icon → Options, hoặc nút ⚙ trong panel):
   - Nhập **Deepgram API key** (tạo miễn phí tại <https://console.deepgram.com/>), rồi bấm _Kiểm tra kết nối_.
   - Chọn ngôn ngữ nói, ngôn ngữ đích (mặc định: Tự động → Tiếng Việt) và dịch vụ dịch.
   - Đăng nhập Google bằng tài khoản web nếu cần dùng tính năng tài khoản. Đăng nhập không phụ thuộc gói hay quyền chia sẻ; cài đặt và Side Panel hiển thị tài khoản và gói đang dùng. Token phiên riêng của extension lưu cục bộ, có hạn 30 ngày kể từ khi đăng nhập và không tự gia hạn; đăng xuất xóa token và yêu cầu máy chủ thu hồi. Token đã cấp trước thay đổi vẫn giữ hạn cũ.

## Sử dụng

1. Mở tab cuộc họp hoặc tab có âm thanh (YouTube, Facebook video…).
2. **Bấm icon extension trên chính tab đó** để mở Side Panel. Chrome chỉ cho ghi âm tab sau khi bạn bấm icon (hoặc phím tắt) trên tab đó, gọi là quyền `activeTab`. Nên ghim icon lên thanh công cụ (biểu tượng 🧩 → 📌).
3. Bấm **▶ Bắt đầu**. Phụ đề tạm thời hiện ở cuối panel, câu hoàn chỉnh kèm bản dịch hiện trong danh sách.
4. Bấm **■ Dừng** để kết thúc. Phiên tự dừng khi tab bị đóng.

Panel vẫn mở khi bạn chuyển sang tab khác. Muốn ghi âm tab mới, hãy **bấm icon extension một lần trên tab mới** rồi bấm Bắt đầu. Nếu bạn bấm Bắt đầu trước và gặp thông báo cấp quyền, chỉ cần bấm icon: phụ đề sẽ tự bắt đầu. Quyền này mất khi tab tải sang trang khác; khi đó chỉ cần bấm icon lại.

Phím tắt: **Alt+Shift+S** bật/tắt phụ đề trên tab hiện tại. Có thể đổi tại `chrome://extensions/shortcuts`.

### Chia sẻ cuộc họp lên web

Luồng nghiệp vụ mục tiêu (các task triển khai ở [docs/v1/tasks.md](../../docs/v1/tasks.md)):

1. URL web của dự án được cấu hình khi build extension bằng tham số `VITE_WEB_APP_URL`; người dùng không phải tự nhập URL realtime hoặc token.
2. Người dùng đăng nhập Google trong extension bằng tài khoản web. Luồng dùng OAuth PKCE với callback extension, không dựa vào cookie đăng nhập web; Google credential chỉ được xử lý ở server. Đăng nhập không bắt buộc để ghi âm, tạo phụ đề, dịch hoặc lưu phiên cục bộ.
3. Khi đang có phiên, người dùng mở tab **Chia sẻ** trong Side Panel và bấm **Chia sẻ cuộc họp**. Extension yêu cầu đăng nhập và server kiểm tra entitlement `publish.live` cùng `share.pin_link`. Nếu chưa đăng nhập hoặc thiếu quyền, extension báo rõ lý do và không bắt đầu đồng bộ; phiên cục bộ vẫn tiếp tục.
4. Khi được phép, server tạo PIN riêng 6–12 chữ số, lưu PIN gốc cùng hash và trả về cho extension. Owner đã xác thực có thể lấy lại PIN gốc khi share còn hợp lệ; không có thao tác nhập PIN cũ, khôi phục hoặc đổi PIN. Share chỉ có hash mà thiếu PIN gốc bị từ chối, không tự đổi PIN; cần bắt đầu cuộc họp mới để chia sẻ. Extension bắt đầu gửi cuộc họp lên web và hiển thị mã QR, đường dẫn viewer cùng PIN.
5. Người xem không cần tài khoản, nhưng phải nhập PIN để xem nội dung đã chia sẻ. Mục tiêu V1 là viewer nhận cập nhật trực tiếp qua SSE; viewer hiện tại mới tải snapshot một lần nên cần tải lại trang để xem nội dung mới. Theo mục tiêu V1, public link/PIN chỉ có hiệu lực khi cuộc họp đang live và bị từ chối sau khi kết thúc.

Đăng nhập không tự gửi cuộc họp lên web. Theo mục tiêu V1, extension dùng cùng token phiên cho web và realtime; chỉ khi bấm **Chia sẻ cuộc họp**, server kiểm tra quyền rồi mới cho publish. Các đoạn cũ trước khi chia sẻ không được gửi.
Nếu mất kết nối khi dừng hoặc đăng xuất và máy chủ không xác nhận được việc kết thúc, extension sẽ cảnh báo; cần khôi phục kết nối và kiểm tra trạng thái cuộc họp trên web.

### Kiến trúc và xem lại cuộc họp

- `apps/realtime` là service Node.js/Fastify riêng, nhận event có version từ extension qua WebSocket `/v1/publish`. Service lưu event có sequence vào PostgreSQL; server chỉ xác nhận event sau khi lưu bền vững. Web Next.js xử lý đăng nhập, API cuộc họp, kiểm tra PIN và quyền đọc.
- Các yêu cầu HTTP tới web dùng API client chung dựa trên `fetch`: URL ban đầu phải cùng origin đã cấu hình, không gửi cookie hay dùng cache. Client trả nguyên response, giữ xử lý redirect mặc định của `fetch` và không tự retry; từng luồng xử lý lỗi và xác thực riêng, bao gồm đăng xuất gửi token trong body.
- PostgreSQL là nguồn dữ liệu chuẩn. Giai đoạn này chỉ chạy tối đa một instance/một process realtime; sau commit, service phát SSE trực tiếp tới viewer qua registry kết nối trong bộ nhớ, không thêm Redis Pub/Sub hay service khác cho luồng này. Khi kết nối lại, viewer nhận phần thiếu theo sequence từ PostgreSQL trong thời hạn replay 24 giờ hoặc tải snapshot mới nếu cần.
- Restart/deploy realtime làm gián đoạn kết nối live vì chỉ có một instance; extension và viewer cần tự kết nối lại. Đây là giới hạn của thiết kế giai đoạn này.
- Chủ cuộc họp có thể đăng nhập website, mở **Cuộc họp** để xem lại metadata và nội dung đã lưu, gồm cả cuộc họp đã kết thúc, theo quyền và thời hạn lưu của tài khoản. Chỉ dữ liệu phát sinh sau khi server chấp nhận chia sẻ được tải lên; phiên chỉ lưu cục bộ và transcript có trước thời điểm chia sẻ không xuất hiện trên website.
- **Trạng thái hiện tại:** OAuth extension, endpoint chia sẻ, publisher token một giờ, WebSocket ingest, PostgreSQL persistence và API lịch sử owner đã có. Hiện extension vẫn tạo PIN và dùng token publisher riêng; chuyển sang server tạo/lưu PIN và dùng chung token phiên là mục tiêu chưa triển khai. Viewer công khai chỉ tải snapshot, chưa có SSE, và API hiện có thể cho xem meeting đã kết thúc nếu share bật `allowTranscriptAfter`. Các phần cần hoàn thiện được ghi trong [lộ trình V1](../../docs/v1/tasks.md). Không nhầm quyền xem lại riêng của chủ cuộc họp với quyền public qua PIN.

### Tóm tắt & xuất biên bản

1. Vào **Cài đặt → Tóm tắt & Biên bản**:
   - **OpenAI**: nhập API key (hoặc để trống để dùng key ở mục Dịch) và model (mặc định `gpt-4o-mini`).
   - **API tương thích khác**: đổi _Base URL_, ví dụ Gemini `https://generativelanguage.googleapis.com/v1beta/openai` hoặc Ollama `http://localhost:11434/v1`. Bấm **Kiểm tra kết nối & thử tóm tắt**; Chrome sẽ hỏi cấp quyền truy cập địa chỉ đó.
   - **Gemini Nano**: bấm _Tải Gemini Nano_. Nano chỉ viết tốt tiếng Anh/Tây Ban Nha/Nhật, nên biên bản được soạn bằng tiếng Anh rồi dịch sang ngôn ngữ đã chọn.
2. Trước khi tạo biên bản, nên đổi tên `Speaker N` ở tab _Phụ đề_ để biên bản ghi đúng người tham dự.
3. Ở tab **Tóm tắt & Biên bản**, chọn mẫu và ngôn ngữ, rồi bấm **📝 Tạo biên bản**. Có thể huỷ giữa chừng.
4. Bấm **✎ Mở & chỉnh sửa** để sửa biên bản, rồi bấm **⬇ Xuất DOCX**.

Cuộc họp dài được chia thành nhiều đoạn, ghi chú từng đoạn rồi gộp lại. Ghi chú của các đoạn được lưu lại, nên khi tạo lại chỉ phần mới được gửi đi.

> Side Panel mặc định nằm bên phải. Muốn chuyển sang trái: `chrome://settings/appearance` → _Side panel position_ → _Show on left_.

## Kiến trúc

```
Side Panel ──START──▶ Service Worker ──tabCapture.getMediaStreamId──▶ streamId
                              │
                              ▼
                     Offscreen Document
       getUserMedia(tab) → AudioContext ─┬─▶ loa (giữ âm thanh cho người dùng)
                                         └─▶ AudioWorklet → PCM16 16 kHz → Deepgram WebSocket
                     transcript (interim/final, speaker) → TranslationQueue → Translator
                              │ runtime messages
                              ▼
         Service Worker (lưu chrome.storage)  +  Side Panel (hiển thị realtime)
```

| Thư mục                         | Nội dung                                                                               |
| ------------------------------- | -------------------------------------------------------------------------------------- |
| `src/background/`               | Service worker: điều phối capture, offscreen document, lưu phiên                       |
| `src/offscreen/`                | Pipeline âm thanh, STT, dịch                                                           |
| `src/sidepanel/`                | Giao diện phụ đề, tab Tóm tắt & Biên bản                                               |
| `src/minutes/`                  | Trang chỉnh sửa và xuất biên bản                                                       |
| `src/options/`                  | Trang cài đặt                                                                          |
| `src/lib/stt/`                  | Interface `SttProvider` + Deepgram                                                     |
| `src/lib/`                      | Thông điệp nội bộ, lưu cài đặt (`chrome.storage`), tạo biên bản, xử lý âm thanh        |
| `packages/core/src/translate/`  | Interface `Translator`, các provider, hàng đợi dịch (cache, retry, giới hạn đồng thời) |
| `packages/core/src/summarize/`  | Interface `Summarizer`: API tương thích OpenAI, Chrome Prompt API (Gemini Nano)        |
| `packages/core/src/minutes/`    | Chia đoạn transcript, prompt/mẫu, map-reduce, chuẩn hoá kết quả, xuất DOCX             |
| `packages/core/src/transcript/` | Xử lý phiên, xuất TXT/SRT                                                              |
| `public/`                       | `manifest.json`, `pcm-worklet.js`, icons                                               |

Phần logic dùng chung (`packages/core`) được dùng cả ở extension và các app web. Thêm provider mới: implement `SttProvider` (`src/lib/stt/SttProvider.ts`) hoặc `Translator` (`packages/core/src/translate/Translator.ts`), rồi đăng ký trong `createSttProvider` / `createTranslator` và trang Options.

## Phát triển

```powershell
pnpm --filter @lst/extension dev        # vite build --watch → dist (bấm reload trong chrome://extensions)
pnpm --filter @lst/extension test       # unit tests (Vitest)
pnpm --filter @lst/extension typecheck
pnpm --filter @lst/extension icons      # tạo lại icon PNG
pnpm --filter @lst/extension package    # đóng gói zip cho Chrome Web Store → dist-zip/
```

## Giới hạn & lưu ý

- Chỉ ghi âm **âm thanh của tab**, tức giọng những người khác. Giọng nói từ micro của bạn không được ghi.
- Nếu báo cần cấp quyền ghi âm cho tab: bấm icon extension (hoặc Alt+Shift+S) khi đang ở tab đó, phụ đề sẽ tự bắt đầu.
- Không thể ghi âm các trang `chrome://` và Chrome Web Store.
- API key được lưu cục bộ trong `chrome.storage.local` và gửi trực tiếp tới Deepgram/OpenAI.
- Với Chrome built-in Translator, cần bấm **Tải mô hình Chrome** trong Cài đặt cho từng cặp ngôn ngữ trước khi dùng.
- Hãy thông báo và xin phép người tham gia trước khi ghi/chép lời cuộc họp.
- Khi tóm tắt bằng dịch vụ đám mây, transcript được gửi tới máy chủ đó; panel luôn ghi rõ địa chỉ nhận. Với cuộc họp nhạy cảm, nên dùng Gemini Nano hoặc LLM chạy trên máy (Ollama).
- Biên bản do AI tạo có thể sai hoặc thiếu; hãy rà soát (bấm mốc thời gian để đối chiếu transcript) trước khi phát hành.
- Phiên bản này chỉ xuất biên bản dạng DOCX với bố cục mặc định. Mẫu riêng của công ty sẽ bổ sung sau; bố cục nằm ở `buildMinutesDocument` trong `packages/core/src/minutes/docx.ts`.
