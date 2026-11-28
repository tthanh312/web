# Đưa Kệ Game lên tên miền của bạn

Bạn cần: tên miền, một tài khoản Supabase (lưu dữ liệu) và một chỗ chứa web (hướng dẫn dưới dùng Cloudflare Pages).
Tên các nút trên Supabase, Cloudflare có thể đổi đôi chút theo thời gian.

## 1. Tạo database trên Supabase

1. Vào https://supabase.com, đăng ký và tạo **New project** (chọn vùng Singapore cho gần Việt Nam).
2. Mở **SQL Editor**, dán toàn bộ nội dung file `supabase.sql`, bấm **Run**.

## 2. Tạo tài khoản quản trị

1. Vào **Authentication > Users > Add user > Create new user**. Nhập email, mật khẩu mạnh, bật **Auto Confirm User**.
2. Quay lại **SQL Editor**, chạy lệnh sau (thay email của bạn):

```sql
insert into public.admins (user_id)
select id from auth.users where email = 'email-cua-ban@example.com'
on conflict do nothing;
```

Kết quả phải báo thêm được 1 dòng. Nếu 0 dòng ở lần chạy đầu, kiểm tra lại email.

3. Trong phần cài đặt **Authentication**, tắt **Allow new users to sign up** vì web không cần người khác đăng ký.

## 3. Điền cấu hình

1. Trong Supabase, lấy **Project URL** (nút **Connect** hoặc phần cài đặt dự án) và **Publishable key** (**Settings > API Keys**).
2. Mở `web/config.js` bằng Notepad, thay 2 chỗ `XXXX`.

Publishable key được phép nằm công khai trong web. **Secret key thì tuyệt đối không** dán vào bất kỳ file nào trong thư mục `web`.

## 4. Chạy thử trên máy

Mở file `web/index.html` bằng trình duyệt. Bấm **Đăng nhập quản trị** ở cuối trang.
Muốn có dữ liệu mẫu: bấm **Nhập file**, chọn `du-lieu-vi-du.json`.

## 5. Đưa web lên mạng (Cloudflare Pages)

1. Vào https://dash.cloudflare.com, mở **Workers & Pages**.
2. **Create application > Get started**, chọn kiểu kéo thả (drag and drop).
3. Đặt tên dự án, kéo thư mục `web` vào, bấm **Deploy**.
4. Web chạy tại `<tên-dự-án>.pages.dev`. Kiểm tra ổn rồi làm bước 6.

## 6. Gắn tên miền

Trong dự án Pages, mở **Custom domains > Set up a domain**, nhập tên miền. Luôn làm bước này trước khi sửa DNS.

- **Tên miền chính** (`tenmien.com`): phải đưa tên miền vào Cloudflare và đổi **nameserver** (ở nơi bạn mua tên miền) sang nameserver Cloudflare cung cấp.
  Nếu tên miền đang dùng email hoặc web khác, kiểm tra các bản ghi DNS đã được chép đủ sang Cloudflare trước khi đổi.
- **Tên miền phụ** (`game.tenmien.com`): không cần đổi nameserver. Tạo bản ghi **CNAME** tại nơi quản lý DNS, tên `game`, giá trị `<tên-dự-án>.pages.dev`.

DNS có thể mất vài phút đến vài giờ mới cập nhật.

## Đã có hosting sẵn (cPanel, DirectAdmin…)?

Bỏ qua bước 5 và 6: tải **các file bên trong** thư mục `web` lên `public_html`, rồi bật SSL (HTTPS) cho tên miền.

## Cập nhật web sau này

Sửa file trong `web`, rồi vào dự án Pages, **Create new deployment** và kéo lại cả thư mục. Dữ liệu game nằm ở Supabase nên không bị mất.

## Lưu ý

- Gói Free của Supabase: 500 MB database, 1 GB lưu ảnh, 5 GB băng thông mỗi tháng. Dự án quá ít hoạt động trong một tuần sẽ bị **tạm dừng**; vào dashboard để mở lại.
- Thỉnh thoảng bấm **Xuất file** để sao lưu. File này chứa dữ liệu và link, không chứa ảnh.
- Chuyển dữ liệu từ bản trên claude.ai: bên đó bấm **Xuất file**, bên này bấm **Nhập file**. Ảnh bìa phải tải lên lại.
- Web công khai chỉ nên đăng link hợp pháp (trang chính thức, Steam, itch.io, GOG, game tự làm). Link bản crack có thể khiến web bị gỡ và bạn chịu trách nhiệm pháp lý.

## Lỗi thường gặp

| Hiện tượng | Cách xử lý |
|---|---|
| "Chưa cấu hình" | Chưa sửa `web/config.js` |
| "Chưa mở được kệ" | Sai URL hoặc key, chưa chạy `supabase.sql`, hoặc dự án đang tạm dừng |
| Đăng nhập được nhưng báo chưa có quyền | Chưa chạy lệnh thêm vào bảng `admins` ở bước 2 |
| Sửa `config.js` mà web không đổi | Triển khai lại, rồi tải lại trang bằng Ctrl+F5 |
