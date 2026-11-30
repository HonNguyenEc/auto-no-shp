# Livestream Connector (Chrome/Edge extension)

Extension cho shop **không dùng Shopee Open API**: đăng nhập backend auto_lives, xem lịch live của brand, lấy ChatroomID (`SPIM-…`) từ trang Shopee Live đang mở rồi gửi về BE để BE thu bình luận qua chatroom public.

## Cài

`chrome://extensions` (hoặc `edge://extensions`) → bật **Developer mode** → **Load unpacked** → chọn thư mục này (thư mục có `manifest.json`).

## Dùng

1. **Đăng nhập**: chọn backend, nhập email shop và **mật khẩu hoặc App key**.
2. **Brand**: chọn brand (chỉ hiện brand trong quyền của tài khoản). Lựa chọn được nhớ lại.
3. **Lịch live**: lịch của brand theo ngày (mặc định hôm nay, giờ VN).
4. **Chatroom**: mở trang live Shopee có phần bình luận, bấm **Lấy ChatroomID**, rồi **Gửi về BE**.
   - Phần đầu thẻ cho biết BE có đang thu phiên manual nào không. **Dừng thu bình luận** gọi `end_manual_session`.
   - Gửi một chatroom khác khi brand đang thu sẽ kết thúc phiên đang chạy, nên phải bấm hai lần.
5. **Kết thúc live**: xem mục dưới.

## Kết thúc live

Không qua BE hay Shopee Open API. Cần mở tab trang live Shopee `live.shopee.vn/pc/live?session=<id>` trong trình duyệt này.

1. Bấm **Kết thúc live** lần 1: tìm tab trang live (tab đang xem trước), lấy `session` từ URL. Chưa làm gì.
2. Bấm lần 2:
   - **Cách 1**: gọi `POST https://live.shopee.vn/webapi/v1/session/<id>/end` **ngay trong tab live** (world MAIN, cookie của trang). API này cần các header chống bot (`x-sap-sec`, `af-ac-enc-dat`, `x-livestreaming-auth`…) do JS của trang sinh cho từng request, nên không gọi được từ service worker hay BE (403 `90309999`). Gọi trong trang thì SDK của Shopee có thể tự gắn các header đó.
   - **Cách 2**, nếu Shopee từ chối cách 1: bấm nút "Kết thúc" trên trang và nút xác nhận trong hộp thoại. Trang tự gọi API trên với đủ header. Extension xác nhận thành công khi request `/end` trả HTTP 200 (theo dõi bằng `webRequest`).
3. Nếu BE đang thu bình luận bằng phiên manual, extension gọi `end_manual_session` để dừng thu.

Kết quả từng lần (HTTP status, body Shopee trả về) được log ở console service worker với tiền tố `[end-live]`.

Nút ở cách 2 được tìm theo chữ, phải khớp nguyên vẹn: `Kết thúc`, `Kết thúc live`, `Kết thúc phát trực tiếp`, `End live`… Shopee đổi chữ thì sửa `END_RX` / `CONFIRM_RX` trong `src/background/live/end-live.js`.

## Sản phẩm phiên live và pin

Bấm **Lấy danh sách** trong thẻ "Live trên Shopee". Extension gọi trong tab trang live (cùng cách với kết thúc live, xem `src/background/live/page-api.js`):

```
GET https://live.shopee.vn/webapi/v1/session/<id>/host/items?visible=true&offset=0&limit=1000
```

- Lấy theo trang 1000 sản phẩm, tối đa 10 trang.
- Mỗi sản phẩm được chuẩn hoá thành `{ itemId, shopId, name, image, price, stock, position, raw }`, lưu ở `chrome.storage.local` khoá `liveItems`. `raw` là object gốc Shopee trả về (`id` = số thứ tự trong giỏ, `item_id`, `name`, `image`, `price_min` tính bằng VND, `item_basic`, `models`…), giữ nguyên để pin.
- Popup hiện danh sách lần lấy gần nhất (tên, item ID, giá, tồn kho), tìm được theo tên hoặc item ID.
- Chưa gửi về BE: BE chưa có endpoint nhận danh sách sản phẩm của shop không dùng Open API.

Bấm **Ghim** ở một sản phẩm để pin lên live, cũng gọi trong tab trang live như trang tự làm:

```
POST https://live.shopee.vn/webapi/v1/session/<id>/show
body: { "item": "<JSON string của object raw>" }
```

Extension kiểm tra danh sách đã lưu thuộc đúng phiên đang mở ở tab live; khác phiên thì báo lấy lại danh sách. Kết quả log ở console service worker với tiền tố `[live-pin]`.

### Pin theo BE

Với phiên chatroom (manual), BE vẫn chấm bình luận và quyết định pin sản phẩm nào (AutoPinWorker), nhưng không gọi được API pin của Shopee. BE lưu quyết định thành **tín hiệu pin** (Redis, giữ 30s, key riêng; tín hiệu video cho app OBS vẫn như cũ), extension đọc rồi pin trên trang live:

1. Khi bật **Pin theo BE** (mặc định bật), đã đăng nhập, đã chọn brand và có tab trang live `live.shopee.vn/pc/live?session=…`: service worker gọi `GET /brands/{brand_id}/livestream/pin-signal` mỗi 2s (204 = không có gì). Lỗi thì giãn ra 15s.
2. Có tín hiệu `{ item_id, chat_room_id, created_at }`: bỏ nếu cũ hơn 30s; tìm tab đang phát **đúng** `chat_room_id` (không thấy thì không pin, tránh pin nhầm shop).
3. Pin như nút **Ghim** (`POST /show`). Chưa có danh sách sản phẩm của phiên, hoặc sản phẩm chưa có trong danh sách, thì tự lấy lại danh sách trước.
4. Kết quả hiện dưới công tắc trong popup và log `[pin-auto]` / `[live-pin]` ở console service worker.

Vòng poll chạy trong service worker (không phụ thuộc tab live có đang được xem hay không); alarm 30s và sự kiện mở tab live khởi động lại vòng poll nếu Chrome tắt service worker. Cần bản backend có endpoint `pin-signal`.

## Tự lấy ChatroomID

BE quyết định brand nào đọc bình luận qua chatroom:

- env BE `IS_API_SHP=false` (mặc định, khi Shopee Open API lỗi): **mọi** shop Shopee chạy luồng manual. Pipeline bỏ qua các bước gọi Shopee API, bình luận chỉ lấy qua chatroom.
- `IS_API_SHP=true`: luồng API như bình thường; riêng brand bật cờ `prefer_chatroom_comments` (`PATCH /brands/{brand_id}/livestream/config`) thì đọc bình luận qua chatroom gắn vào phiên API.

Khi BE cho phép và thẻ **Tự lấy ChatroomID** đang bật (mặc định bật), service worker chạy mỗi 30s, **không cần lịch live**:

1. Lấy ChatroomID mà một tab Shopee còn mở vẫn đang gọi trong 60s gần nhất, nên **trang live Shopee có phần bình luận phải đang mở** trong trình duyệt này.
2. Nếu BE chưa đọc chatroom đó thì gọi `attach_chatroom`: BE mở (hoặc thay) phiên manual; với `IS_API_SHP=true` và có phiên API đang live thì gắn chatroom vào phiên API.

### Tự kết thúc live

Cùng vòng 30s, extension tắt live Shopee của phiên manual BE đang thu, trong tab đang phát đúng chatroom đó (như nút **Kết thúc live**: API của trang, không được thì bấm nút trên trang; thử tối đa 3 lần). Hai lý do:

1. **Chính: tới giờ kết thúc của lịch.** Một lịch Shopee hôm nay của brand vừa qua `expected_live_at` + `duration_minutes` (trễ tối đa 30 phút; bỏ qua lịch `cancelled`). Tắt xong thì gọi `end_manual_session` để BE dừng thu.
2. **Lệnh từ BE: admin bấm kết thúc.** BE đóng phiên manual và trả `ended_chat_room_id` trong `manual_session_status` khi admin bấm **End now** trên lịch, gọi `end_manual_session` (**Dừng thu bình luận**), hoặc pipeline lịch chạy bước kết thúc. Extension tắt live ngay ở vòng kế tiếp.

Mỗi chatroom chỉ tắt một lần và không bị gửi lại về BE (BE cũng trả 409 cho `attach_chatroom` với chatroom đã kết thúc). Phiên manual tự dừng vì chatroom lỗi kéo dài (safety net của worker) **không** tắt live. Log ở console service worker với tiền tố `[auto-end]`.

Extension gửi chatroom của bất kỳ trang live Shopee nào đang mở cho brand đang chọn, nên chỉ mở trang live của đúng shop đó. Nút **Gửi về BE** cũng gọi `attach_chatroom` khi BE cho phép.

## Chạy song song với app

Đăng nhập ở extension **không** làm app đang chạy bị đăng xuất, kể cả dùng chung tài khoản hay App key:

- Token BE là JWT không trạng thái: một lần login hay refresh mới không thu hồi phiên khác.
- **Đăng xuất** ở extension chỉ xoá token trên máy này. Extension không gọi `POST /auth/logout`, vì với đăng nhập bằng mật khẩu, API đó thu hồi phiên của tài khoản trên mọi thiết bị.
- Nên dùng **App key**: nhập sai mật khẩu nhiều lần sẽ khoá đăng nhập bằng mật khẩu, còn App key không bị khoá. Phiên App key cũng không mất khi shop đổi mật khẩu, chỉ hết khi key bị thu hồi.
- Đổi mật khẩu shop sẽ đăng xuất các phiên đăng nhập bằng mật khẩu, gồm cả extension.

## API backend dùng (prefix `/api/v1`)

| Việc | API |
| --- | --- |
| Đăng nhập | `POST /auth/login` `{email, password}`, ô mật khẩu nhận cả App key |
| Làm mới token | `POST /auth/refresh` `{refresh_token}`, tự gọi khi gặp 401 |
| Danh sách brand | `GET /brands/options` |
| Lịch live | `GET /live-schedules?page=1&page_size=100&brand_ids=<id>&date_from=<ngày>&date_to=<ngày>` |
| Trạng thái phiên manual | `GET /brands/{brand_id}/livestream/manual_session_status` |
| Gửi ChatroomID | `POST /brands/{brand_id}/livestream/start_manual_session` `{chat_room_id}` |
| Dừng thu | `POST /brands/{brand_id}/livestream/end_manual_session` |
| Gắn chatroom (brand ưu tiên chatroom) | `POST /brands/{brand_id}/livestream/attach_chatroom` `{chat_room_id}` |
| Tín hiệu pin (phiên chatroom) | `GET /brands/{brand_id}/livestream/pin-signal` → `{item_id, chat_room_id, created_at}` hoặc 204 |

Thêm backend mới: sửa `BACKENDS` trong `src/shared/config.js` và thêm host vào `host_permissions` của `manifest.json`.

## Cấu trúc

```
manifest.json
src/
  shared/                  dùng chung cho service worker và popup
    config.js              URL backend, hằng số
    messages.js            loại message popup → service worker
    storage.js             token (chrome.storage.local) và lựa chọn người dùng
  background/              service worker: giữ token, gọi BE, bắt ChatroomID
    index.js               điểm vào, định tuyến message
    handlers.js            xử lý từng loại message
    api/
      http-client.js       fetch + Bearer, tự refresh token khi 401
      auth-api.js          login / logout
      brand-api.js
      schedule-api.js
      manual-session-api.js
      pin-signal-api.js    đọc tín hiệu pin của BE
    auto/
      chatroom-auto.js     alarm 30s: tự gửi ChatroomID của tab live đang mở (attach_chatroom)
      pin-signal-auto.js   poll 2s tín hiệu pin của BE rồi pin trên trang live
      live-end-auto.js     tắt live: tới giờ kết thúc của lịch, hoặc BE yêu cầu (ended_chat_room_id)
    live/
      page-api.js          gọi webapi live.shopee.vn ngay trong tab live
      end-live.js          kết thúc live (API của trang, không được thì bấm nút)
      live-items.js        danh sách sản phẩm phiên live
      live-pin.js          pin sản phẩm lên live (POST /show)
    capture/
      chatroom.js          bắt ChatroomID bằng webRequest, đọc Resource Timing của trang
      page-capture.js      cookie + ChatroomID của tab hiện tại
  popup/
    popup.html / popup.css
    index.js               chọn màn đăng nhập hoặc màn chính
    lib/                   rpc tới service worker, helper DOM
    views/                 login-view.js, main-view.js
```

## Cách lấy ChatroomID

Trang live tự gọi `chatroom-live.shopee.vn/api/v1/fetch/chatroom/<SPIM-…>/message`. Extension:

1. Bắt request đó ở mọi tab bằng `webRequest`, lưu theo tab (`chrome.storage.session`).
2. Nếu request chạy trước khi service worker khởi động, đọc lại Resource Timing của trang, kể cả iframe.
3. Khi bấm **Lấy ChatroomID** mà chưa có: chờ tối đa 15s cho lần gọi tiếp theo.

## Cookie

Extension lấy toàn bộ cookie của tab (kể cả `HttpOnly`) nhưng **chưa gửi BE** vì BE chưa có endpoint nhận cookie. Cookie đầy đủ chỉ được log ở console service worker (`chrome://extensions` → Livestream Connector → **service worker**). Popup chỉ hiện số lượng cookie. Khi gửi về BE, chỉ nên gửi `SPC_SC_SESSION` (xem `monitor-livestream/docs/shopee-cookie-flow.md`).
