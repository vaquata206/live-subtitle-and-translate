import { Card, CardContent, CardHeader } from '@lst/ui/components/card';

export function ExtensionConnection() {
  return (
    <section aria-labelledby="extension-sync-title">
      <Card>
        <CardHeader>
          <h2 id="extension-sync-title">Kết nối extension</h2>
        </CardHeader>
        <CardContent>
          <p>Mở Cài đặt của extension và chọn đăng nhập bằng Google. Không cần tạo hoặc sao chép token từ web.</p>
          <p>
            Đăng nhập không tự đồng bộ nội dung. Trong phiên đang ghi, bấm Chia sẻ cuộc họp để tạo liên kết và PIN; máy
            chủ sẽ kiểm tra quyền chia sẻ. Ghi âm và phụ đề cục bộ không yêu cầu đăng nhập.
          </p>
        </CardContent>
      </Card>
    </section>
  );
}
