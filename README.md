# 🏦 Bot Thông Báo Dòng Tiền Vietcombank 24/7 (`bot-vcb`)

Ứng dụng siêu nhẹ (~60MB RAM, Node.js 22+ `node:sqlite`) chạy 24/7 trên Cloud kể cả khi bạn tắt máy tính:
- Tự động quét Gmail IMAP mỗi **5 phút** (đọc chuẩn `Biên lai chuyển tiền qua tài khoản`, `Thông báo giao dịch thẻ`, `Biến động số dư +/-`, chống trùng tuyệt đối bằng `messageId`).
- Tự động gắn thẻ loại trừ các khoản vay/mượn/nội bộ không phân biệt hoa/thường và dấu (`cho vay`, `muon tien`, `tra no`, `noi bo`).
- **Thông báo Telegram tức thì** khi có giao dịch mới kèm **Thực dương tạm tính trong ngày** và nút bấm **`🚫 Loại trừ`** ngay dưới tin nhắn.
- **Tự động gửi báo cáo tổng kết lúc `23:00` hàng ngày** (múi giờ `Asia/Ho_Chi_Minh`).
- **Web Dashboard Dark Mode** tích hợp sẵn ngay trên URL deploy (4 thẻ KPI, biểu đồ 7/30 ngày, bộ lọc ngày, nút gạt Loại trừ tức thì, Cài đặt).
- **Chống mất dữ liệu miễn phí 100% trên Render Free:** Mọi khoản tiền vào nhập tay, SMS webhook, trạng thái Loại trừ và cài đặt được **tự động sao lưu vào thư mục riêng `VCB-Cashflow-Backup` trong chính Gmail của bạn** (đánh dấu đã đọc, không làm rối Hộp thư đến) và tự khôi phục toàn bộ mỗi khi Render khởi động lại.

---

## ⚠️ Lưu ý quan trọng trước khi deploy lên hệ thống mới

Nếu bot bán hàng cũ (`tele-shop-bot`) vẫn đang chạy với token `@botbanacc69_bot`, **không dùng chung cùng 1 `BOT_TOKEN` cho 2 server cùng lúc** (Telegram sẽ báo lỗi `409 Conflict`). Bạn chọn 1 trong 2 cách:
- **Cách A:** Tắt/Suspend service cũ trên Render rồi dùng lại `BOT_TOKEN` cũ cho service `bot-vcb` mới.
- **Cách B (Khuyên dùng nếu muốn giữ bot bán hàng cũ):** Mở `@BotFather` -> `/newbot` tạo 1 bot Telegram mới riêng cho VCB (mất 30 giây), bấm **Start** với bot mới đó, rồi lấy `BOT_TOKEN` mới điền vào `bot-vcb`.

---

## Biến môi trường cần điền trên Cloud (Render / Koyeb / Railway / Fly.io)

| Biến | Giá trị mẫu | Ghi chú |
|---|---|---|
| `BOT_TOKEN` | `123456:ABC...` | Token bot Telegram từ `@BotFather` |
| `BOT_USERNAME` | `ten_bot_cua_ban` | Username bot (không có `@`) |
| `ADMIN_ID` | `123456789` | Chat ID Telegram của bạn (chỉ ID này được dùng bot) |
| `GMAIL_USER` | `tenban@gmail.com` | Gmail nhận email Vietcombank |
| `GMAIL_APP_PASSWORD` | `xxxxxxxxxxxxxxxx` | Mật khẩu ứng dụng Gmail 16 ký tự |
| `BANK_SEARCH_KEYWORD` | `Vietcombank` | Từ khóa lọc email ngân hàng |
| `DEFAULT_EXCLUDE_KEYWORDS` | `cho vay,muon tien,tra no,noi bo` | Từ khóa tự động loại trừ |
| `DAILY_REPORT_TIME` | `23:00` | Giờ gửi báo cáo hàng ngày (giờ Việt Nam) |
| `INSTANT_TELEGRAM_ALERT` | `true` | Gửi thông báo ngay khi có giao dịch mới |
| `SYNC_INTERVAL_MINUTES` | `5` | Chu kỳ quét Gmail (phút) |
| `DASHBOARD_PASSWORD` | *(tùy chọn)* | Mật khẩu khóa Web Dashboard công khai |
| `APP_URL` | `https://<ten-app>...` | URL công khai sau khi deploy (để tự giữ thức & mở link từ Telegram) |

---

## Chọn 1 trong 3 nền tảng Cloud chạy 24/7 (Tắt máy tính vẫn chạy)

### Cách 1: Render.com (Miễn phí, quen thuộc nhất — có sẵn `render.yaml`)
1. Vào [dashboard.render.com](https://dashboard.render.com) -> **New +** -> **Web Service** (hoặc **Blueprint** để tự đọc `render.yaml`).
2. Chọn repo GitHub **`anhbau88/bot-vcb`**.
3. Cấu hình:
   - **Region:** `Singapore`
   - **Runtime:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `node src/index.js`
   - **Instance Type:** `Free`
4. Điền bảng **Environment Variables** ở trên -> bấm **Create Web Service**.
5. **Giữ Render Free thức 24/7 không ngủ:** Vào [cron-job.org](https://cron-job.org) (miễn phí) -> tạo lịch gọi `https://<ten-app>.onrender.com/health` mỗi **5 phút**.

### Cách 2: Koyeb.com (Miễn phí, có sẵn `Dockerfile`, hỗ trợ Singapore)
1. Vào [app.koyeb.com](https://app.koyeb.com) -> **Create Web Service** -> chọn **GitHub** -> repo **`anhbau88/bot-vcb`**.
2. Chọn builder **Dockerfile** (đã tạo sẵn trong repo) -> Region **Singapore** -> Instance **Free**.
3. Health check path: `/health` (port `3000`).
4. Thêm các **Environment Variables** ở bảng trên -> bấm **Deploy**.
5. Gắn thêm ping mỗi 5 phút tới `https://<ten-app>.koyeb.app/health` trên [cron-job.org](https://cron-job.org) để giữ service luôn thức.

### Cách 3: Railway.app (Không bao giờ ngủ, siêu ổn định)
1. Vào [railway.app](https://railway.app) -> **New Project** -> **Deploy from GitHub Repo** -> chọn **`anhbau88/bot-vcb`**.
2. Railway tự nhận `Dockerfile` -> vào tab **Variables** nhập bảng biến môi trường ở trên.
3. Vào tab **Settings -> Networking -> Generate Domain** để lấy URL Web Dashboard (không cần cron-job.org ping vì Railway chạy liên tục 24/7).

---

## Các lệnh trên Telegram Bot
- **Nhập thẳng số tiền** (VD: `500000`, `500k`, `2.5tr`, `1tr5 Khach thanh toan`) — Bot tự nhận diện là **Tiền vào (`INCOME`)**, cộng Thực dương ngay và có nút **`🗑️ Xóa (Nhập nhầm)`**
- `/menu` — Bảng điều khiển dòng tiền hôm nay & nút bấm nhanh
- `/homnay`, `/homqua`, `/7ngay`, `/thangnay` — Xem Thực dương theo khoảng ngày
- `/dongbo` — Quét Gmail Vietcombank ngay lập tức
- `/chi 150k Noi dung` — Ghi nhanh 1 khoản tiền ra (nếu cần)
- `/giaodich` — Danh sách giao dịch gần nhất kèm nút bấm **Loại trừ**
- `/tukhoa`, `/them_tukhoa <từ>`, `/xoa_tukhoa <từ>` — Quản lý từ khóa vay/mượn
- `/caidat`, `/gio_baocao 23:00`, `/chuky 5` — Cài đặt thông báo & lịch quét

---

## 📱 Tự động nhận TIỀN VÀO từ SMS Vietcombank bằng iPhone Shortcuts (2 phút)

Mặc định Vietcombank chỉ gửi biên lai **tiền đi** qua Gmail; còn **tiền vào** sẽ báo qua SMS Banking / OTT. Để bot tự động nhận **cả tiền vào lẫn tiền ra tức thì sau 2 giây** (và tự chống trùng với Gmail):

1. Mở ứng dụng **Phím tắt (Shortcuts)** trên iPhone -> chọn tab **Tự động hóa (Automation)** ở thanh dưới cùng.
2. Bấm dấu **`+`** góc trên phải -> chọn **Tin nhắn (Message)**.
3. Cấu hình điều kiện:
   - **Tin nhắn chứa (Message Contains):** nhập `VND` *(để trống ô Người gửi nếu không có Vietcombank trong danh bạ — bot tự lọc bỏ OTP/tin nhắn thường)*.
   - Chọn **Chạy ngay lập tức (Run Immediately)** -> bấm **Tiếp (Next)**.
4. Chọn **Tự động hóa trống mới (New Blank Automation)** -> bấm **Thêm tác vụ (Add Action)**.
5. Tìm và chọn **Lấy nội dung của URL (Get Contents of URL)**:
   - **URL:** dán link Render của bạn kèm mật khẩu `DASHBOARD_PASSWORD`:
     `https://<ten-app-cua-ban>.onrender.com/api/webhook/vcb?secret=<DASHBOARD_PASSWORD>`
   - Bấm mũi tên mở rộng (`>`):
     - **Phương thức (Method):** `POST`
     - **Phần nội dung yêu cầu (Request Body):** `JSON`
     - Bấm **Thêm trường mới** -> kiểu **Văn bản (Text)**:
       - Khóa (`Key`): `text`
       - Giá trị (`Text`): chạm vào ô rồi chọn **`Đầu vào phím tắt` (`Shortcut Input`)** ở thanh gợi ý bàn phím.
6. Bấm **Xong (Done)** để lưu! Từ giờ mỗi khi có SMS biến động số dư `+VND` hay `-VND`, iPhone tự đẩy lên bot và gửi thông báo Telegram ngay lập tức.
