# MA SÓI LEGENDS v1.0 – bản nhiều người chơi có voice chat

## Có gì mới so với bản 0.1
- **Chơi thật nhiều người qua Internet**: tạo phòng có mã 6 ký tự, gửi link mời. Hỗ trợ 5–20 người, có thể thêm bot cho đủ người.
- **Mic luôn nói được trong mọi trận**: lúc ở phòng chờ, ban đêm, ban ngày, lúc bỏ phiếu, kể cả khi đã chết.
  Chỉ bị tắt mic + khóa chat khi bị **Bà Câm** phong ấn (cả ngày hôm sau).
  Chủ phòng có thể *tự chọn* bật thêm: "Ban đêm chỉ Sói nghe nhau", "Người chết chỉ nói với người chết" (mặc định TẮT).
- **Sự kiện cập nhật trực tiếp** cho mọi người: chết, treo cổ, phong ấn, Thợ săn bắn, Thằng Ngốc lộ vai, ai vừa vào/ra phòng, đổi chủ phòng…
  Có tab "Diễn biến" lưu lại toàn bộ.
- **Máy chủ quyết định mọi thứ**: chia vai, đếm giờ, tính phiếu, thắng/thua. Mỗi người chỉ nhận đúng thông tin của mình nên không lộ bài khi bấm F12.
- **Đêm có thời gian cố định** để không ai đoán được vai qua việc đêm kết thúc sớm.
- **Vai mới**: Bà Câm 🤐, Già Làng 👴, Thằng Ngốc 🤪 (cùng Sói, Tiên Tri, Bảo Vệ, Phù Thủy, Thợ Săn, Dân Làng). Chủ phòng bật/tắt từng vai.
- **Giao diện mới**: nền lâu đài dưới trăng, đổi màu theo ngày/đêm/bỏ phiếu, thẻ vai lật, viền xanh sáng khi ai đang nói, đếm số phiếu trực tiếp trên avatar.
- **Tự kết nối lại** khi mạng chập chờn hoặc chuyển app, giữ màn hình sáng trong trận, cài được như app (PWA).

## Các lỗi đã sửa từ bản cũ
- Bản cũ dùng bộ nhớ đệm "ưu tiên cache" nên **không bao giờ cập nhật bản mới** → nay ưu tiên mạng, luôn lấy bản mới nhất.
- Phù thủy cứu nhầm người / cứu cả khi chưa có ai bị cắn; Sói khác không hành động; Thợ săn không có kỹ năng; bot bỏ phiếu cả cho chính mình; hòa phiếu xử lý sai; người chết vẫn thao tác được.
- Không có voice chat thật, không có phòng chung → nay có đầy đủ.

## Chạy thử trên máy tính
Cần Node.js 18 trở lên (không cần `npm install` vì không dùng thư viện ngoài).
```
node server.js
```
Mở http://localhost:3000 – mở thêm một tab ẩn danh để giả làm người thứ hai.
(Mic chỉ chạy trên `localhost` hoặc trang `https://`.)

## Đưa lên Render (thay bản cũ ở ma-soi-ugtu.onrender.com)
1. Đẩy toàn bộ thư mục này lên GitHub (thay file cũ trong repo đang nối với Render).
2. Trên Render, dịch vụ phải là loại **Web Service** (không phải Static Site):
   - Build Command: `npm install` (hoặc để trống)
   - Start Command: `node server.js`
3. Nếu dịch vụ cũ là Static Site: tạo **New → Web Service** từ cùng repo với cấu hình trên.

### Bật TURN của Metered (để ai cũng nghe được mic, kể cả mạng 4G/công ty)
Trong Render → Environment, thêm:
- `METERED_DOMAIN` = tên miền app Metered của bạn, ví dụ `masoi.metered.live`
- `METERED_API_KEY` = API key trong trang Metered (mục TURN Server → API Key)

Hoặc nhập trực tiếp: `TURN_URLS` (cách nhau dấu phẩy), `TURN_USERNAME`, `TURN_CREDENTIAL`.
Không có TURN thì vẫn chạy bằng STUN miễn phí, nhưng một số mạng 4G có thể không nghe được nhau.

## Lưu ý
- Gói miễn phí của Render sẽ "ngủ" sau 15 phút không ai vào; lần mở đầu tiên mất khoảng 30–60 giây.
- Phòng chơi lưu trong bộ nhớ máy chủ: khi Render khởi động lại, các phòng đang mở sẽ mất.
- Voice dùng kết nối trực tiếp giữa từng cặp người chơi; 18–20 người cùng bật mic cần mạng ổn định (mỗi người tải lên khoảng 0,5–1 Mbps).
- iPhone: tắt nút gạt im lặng; nếu không nghe thấy thì chạm vào màn hình một lần.
