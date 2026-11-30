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
- Mỗi sản phẩm được chuẩn hoá thành `{ itemId, shopId, name, image, price, stock, position, raw }`, lưu ở `chrome.storage.local` khoá `liveItems`, **theo brand**, kèm bộ sản phẩm của brand lúc lấy (`active_item_set_id` trong `GET /brands/{brand_id}/livestream/config`, nhớ 60s).
- Bộ sản phẩm của brand đổi thì danh sách cũ bị bỏ, không giữ lại: popup báo bấm **Lấy danh sách**, Pin theo BE tự lấy lại. **Chuẩn bị** (tự lên live) đọc bộ mới ngay nên bỏ danh sách cũ luôn, không chờ 60s. `raw` là object gốc Shopee trả về (`id` = số thứ tự trong giỏ, `item_id`, `name`, `image`, `price_min` tính bằng VND, `item_basic`, `models`…), giữ nguyên để pin.
- Popup hiện danh sách lần lấy gần nhất (tên, item ID, giá, tồn kho), tìm được theo tên hoặc item ID.
- Chưa gửi về BE: BE chưa có endpoint nhận danh sách sản phẩm của shop không dùng Open API.

Bấm **Ghim** ở một sản phẩm để pin lên live, cũng gọi trong tab trang live như trang tự làm:

```
POST https://live.shopee.vn/webapi/v1/session/<id>/show
body: { "item": "<JSON string của object raw>" }
```

Extension kiểm tra danh sách đã lưu thuộc đúng phiên đang mở ở tab live; khác phiên thì báo lấy lại danh sách. Kết quả log ở console service worker với tiền tố `[live-pin]`.

**Pin bằng client app (thử nghiệm):** `/show` dùng instance HTTP đã khởi tạo của app Shopee thay cho `fetch`. Adapter chỉ hỗ trợ bundle `1f51cc1e4c4c4748fa84` đã đối chiếu; kiểm tra đúng origin, trang `/pc/live`, session, base URL và dạng client. Không có client/build phù hợp thì dừng, không fallback sang request thiếu chữ ký. Không tự tạo hoặc lưu chữ ký. Chưa xác minh header trên trình duyệt thực tế; cần thử pin bằng tay từ popup trước khi bật Pin theo BE. API lấy danh sách và các API khác vẫn dùng cách cũ.

Nếu pin tự động gặp lỗi, **Pin theo BE tự tắt** để tránh lặp request có kết quả chưa rõ. Kiểm tra sản phẩm trên trang trước khi thử lại. Không tự retry lệnh pin.

**Giữ URL live:** extension lưu URL `/pc/live?session=…` gần nhất theo từng tab trong phiên trình duyệt. Khi tab rời trang live, mở lại popup sẽ có nút **Quay lại live … (tab …)**. Chỉ bấm sau khi đã xử lý đăng nhập/xác minh của Shopee; nút điều hướng một lần, không tự back/reload, không vượt trang chặn và không bảo đảm phiên cũ còn hoạt động. Đóng tab thì xoá URL của tab. Quay lại URL không tự bật lại Pin theo BE; kiểm tra đúng shop/phiên trước khi bật.

Sau Go Live thành công, extension theo dõi tab trong 60 giây. Nếu trang hiển thị **Page Unavailable / Sorry, something went wrong**, tự quay lại `/pc/live?session=…` của phiên vừa bắt đầu, tối đa 2 lần, không chiếm focus. Không tự chuyển khỏi URL đăng nhập/xác minh hoặc phiên live khác. Đây chỉ là phục hồi trang hiển thị, không gọi lại lệnh bắt đầu live và không bảo đảm Shopee sẽ cho tải trang thành công.

### Pin theo BE

Với phiên chatroom (manual), BE vẫn chấm bình luận và quyết định pin sản phẩm nào (AutoPinWorker), nhưng không gọi được API pin của Shopee. BE lưu quyết định thành **tín hiệu pin** (Redis, giữ 30s, key riêng; tín hiệu video cho app OBS vẫn như cũ), extension đọc rồi pin trên trang live:

1. Khi bật **Pin theo BE** (mặc định bật), đã đăng nhập, đã chọn brand và có tab trang live `live.shopee.vn/pc/live?session=…`: service worker gọi `GET /brands/{brand_id}/livestream/pin-signal` mỗi 2s (204 = không có gì). Lỗi thì giãn ra 15s.
2. Có tín hiệu `{ item_id, chat_room_id, created_at }`: bỏ nếu cũ hơn 30s; tìm tab đang phát **đúng** `chat_room_id` (không thấy thì không pin, tránh pin nhầm shop).
3. Pin như nút **Ghim** (`POST /show`). Chưa có danh sách sản phẩm của phiên, hoặc sản phẩm chưa có trong danh sách, thì tự lấy lại danh sách trước.
4. Kết quả hiện dưới công tắc trong popup và log `[pin-auto]` / `[live-pin]` ở console service worker.

Vòng poll chạy trong service worker (không phụ thuộc tab live có đang được xem hay không); alarm 30s và sự kiện mở tab live khởi động lại vòng poll nếu Chrome tắt service worker. Cần bản backend có endpoint `pin-signal`.

## Tự lên live

Gọi API của trang `live.shopee.vn` ngay trong tab đó, như trang tự làm (SDK của trang gắn header chống bot). Không bấm gì trên trang.

Mở trang Kênh người bán `banhang.shopee.vn/creator-center/insight/live/list` (đã đăng nhập shop). Chưa có tab `live.shopee.vn` thì extension mở trang thiết lập `live.shopee.vn/pc/setup?from=seller_center` ở nền, ngay cạnh tab Kênh người bán (như nút **Bắt đầu Livestream**), chờ trang tải xong rồi gọi API trong tab đó. Tab banhang không gọi thẳng được API `live.shopee.vn`: khác origin và không có SDK chống bot của trang live. Chỉ dùng tab `live.shopee.vn/pc/…`: JS của app live trên các trang đó gắn `X-Livestreaming-Auth`, `af-ac-enc-dat` (chữ ký từng request) vào `fetch` của trang. Trang gốc `live.shopee.vn/` không có, nên `host/items` bị 403 `90309999`.

Shopee không có bước tạo phiên: mỗi tài khoản luôn có một **phiên nháp** (`status: 0`) và trang thiết lập chỉ sửa phiên đó.

**Chuẩn bị**:

1. Đọc thông tin lên live BE lưu cho brand: `GET /brands/{brand_id}/livestream/config` → `live_title`, `live_description`, `live_cover_image_url`, `live_is_test`, `active_item_set_id`.
2. `GET /webapi/v1/session` → phiên nháp (`session_id`, `device_id`, `chatroom_id`). Phiên không ở trạng thái nháp thì dừng.
3. `PUT /webapi/v1/session/<id>` `{session, title, cover_pic, description, product_type, device_id, subtitle, is_test, is_buy_box}`. Tiêu đề thay `{{now.date()}}` bằng ngày giờ VN `dd.MM` như BE; BE thiếu tiêu đề thì giữ tiêu đề của phiên nháp. Ảnh bìa là mã ảnh Shopee: chỉ dùng ảnh của BE khi URL là ảnh Shopee (`…/file/vn-11134104-…`), không thì giữ ảnh của phiên nháp (chưa có API tải ảnh lên).
4. Có `active_item_set_id` thì: `GET …/product_set` tìm bộ đó (`set_id`), `POST …/product_set/attach` `{set_id: [<id>]}` (attach lưu giỏ luôn ở Shopee), rồi đọc toàn bộ giỏ `GET …/host/items?session=<id>&limit=1000&offset=0` để báo số sản phẩm. Trang còn gọi `PUT …/items` khi bấm **Tiếp theo**, extension bỏ bước này (xem "Chữ ký của app live" bên dưới).
5. URL/key đẩy luồng: chuyển tab sang trang xem trước `live.shopee.vn/pc/preview?session=<id>`. Trang tự gọi `GET …/preview` (đủ chữ ký) và hiện ô URL (`rtmp://push-tx.lvb.shopee.vn/live/`) và Key (`vn-live-…?txSecret=…`), extension bấm hai nút **Copy** cạnh URL và Key, trong lúc bấm tạm bắt chữ trang chép vào clipboard (`navigator.clipboard.writeText` / `document.execCommand("copy")`), bấm xong trả lại như cũ. Không bắt được thì đọc chữ URL/Key hiện trên trang.
6. Gửi về BE cho app OBS: `PUT /brands/{brand_id}/obs/stream-config` `{server_url, stream_key}`. API này BE chỉ cho admin; tài khoản shop bị 403 thì popup báo, key vẫn hiện trong popup.

**Bắt đầu live** (bấm hai lần, sau khi OBS đã đẩy luồng): trên trang xem trước của phiên, bấm nút **Bắt đầu** (cùng nút xác nhận nếu có). Trang tự gọi `POST …/live` với đủ chữ ký; extension coi là thành công khi request `/live` của tab trả HTTP 200. Xong thì tab ở `live.shopee.vn/pc/live?session=<id>` để pin, kết thúc live và lấy chatroom chạy như cũ. Phiên đã live hoặc kết thúc ở chỗ khác thì trang không còn nút **Bắt đầu**: báo lỗi, không bấm gì.

**Chữ ký của app live.** Request của chính trang có thêm `X-Livestreaming-Auth` và `X-LS-SZ-TOKEN`, ký riêng từng request bằng client riêng của app. Request extension gọi bằng `fetch` trong trang chỉ có header của SDK chống bot (`x-sap-sec`, `af-ac-enc-dat`…). Mở trang bằng URL không phải nguyên nhân: request của trang trong cùng tab vẫn đủ header.

| API | Không có chữ ký của app |
| --- | --- |
| `GET session`, `PUT session/<id>`, `product_set`, `product_set/attach`, `host/items` | được |
| `PUT session/<id>/items` | `7913016 ErrorSVFailed`: extension bỏ, attach đã lưu giỏ |
| `GET session/<id>/preview` | `7940003` "phần mềm hỗ trợ livestream không hợp lệ": để trang xem trước tự gọi, đọc URL/Key trên trang |
| `POST session/<id>/live` | không gọi: bấm nút **Bắt đầu** để trang tự gọi |

Extension không tự tạo chữ ký và không giả lập các bước kiểm tra bot của trang (`cbauth/…`). API nào cần chữ ký thì để chính trang gọi. `7940003` là Shopee đánh dấu thiết bị dùng phần mềm hỗ trợ livestream: nên hạn chế gọi thêm các API thiếu chữ ký trên tài khoản đó.

Log ở console service worker với tiền tố `[go-live]`.

## Ghi API Shopee (dò luồng tự lên live)

Luồng tự lên live (tạo phiên, gắn giỏ hàng, lấy URL/key đẩy luồng) sẽ gọi API của trang như các phần trên. Trước khi viết, cần biết trang gọi API nào với body ra sao. Thẻ **Ghi API Shopee** ghi lại các API đó:

1. Bật **Ghi**. Extension gắn `chrome.debugger` (Network) vào mọi tab `*.shopee.vn`, kể cả tab mở sau đó. Chrome hiện thanh "đang gỡ lỗi trình duyệt"; bấm Huỷ trên thanh đó là dừng ghi.
2. Tự làm một lượt: `banhang.shopee.vn/creator-center/insight/live/list` → **Bắt đầu Livestream** → điền tiêu đề, ảnh bìa, mô tả, thêm sản phẩm → **Tiếp theo** → trang có URL/Key → **Bắt đầu**.
3. Tắt **Ghi**, bấm **Tải log (JSON)**.

Mỗi dòng log là một điều hướng trang (`kind: "page"`, để biết nút mở trang nào) hoặc một API (`kind: "api"`: method, URL, header request trừ cookie, body request, HTTP status, body response). Chỉ ghi XHR/fetch tới `/api/` và `/webapi/` của `*.shopee.vn`, bỏ log/tracking và API bình luận. Giữ 400 request gần nhất, body dài hơn 30.000 ký tự bị cắt.

Nút **Bắt đầu Livestream** ở banhang mở trang thiết lập ở tab mới, nên DevTools của tab cũ không thấy request nào. Recorder thì vẫn thấy. Recorder không chèn JS vào trang, nên SDK chống bot của Shopee không thấy gì lạ.

File tải xuống tự che các header xác thực/chữ ký, cookie, token, device ID, stream key và URL RTMP theo các tên trường đã nhận diện; body không phải JSON hoặc bị cắt được bỏ khỏi bản xuất. Áp dụng cả các entry cũ. Đây không phải bộ ẩn danh toàn bộ: vẫn kiểm tra thông tin cá nhân trước khi chia sẻ. Log lưu nội bộ vẫn có thể chứa dữ liệu nhạy cảm; bấm **Xoá log** khi không cần nữa. Log ở console service worker với tiền tố `[api-rec]`.

### Log chẩn đoán API pin

Recorder lưu thêm `initiator`: loại nguồn gọi, file script, tên hàm, dòng/cột (đếm từ 0), tối đa 32 frame mỗi stack và 4 tầng stack. Bật Debugger để lấy stack, không đặt breakpoint và yêu cầu bỏ qua các lần pause. Nếu không bật được stack thì vẫn ghi request/response; stack không có không có nghĩa là request lỗi. Không thu mã nguồn hoặc biến của trang.

1. Reload extension sau khi cập nhật, tắt **Ghi** nếu đang bật rồi **Xoá log** cũ.
2. Mở tab live đã đăng nhập, bật **Ghi API Shopee**.
3. Pin thử 1–2 sản phẩm trên trang Shopee, chờ request hoàn tất.
4. Tắt **Ghi**, **Tải log (JSON)** và kiểm tra trước khi chia sẻ.

Đây chỉ là bước chẩn đoán nguồn ký; chưa bổ sung chữ ký cho API pin. Không dùng chữ ký trong log làm giá trị cố định cho request mới.

Kiểm thử helper chẩn đoán (Node.js 20+, không cần cài thư viện): `node --test tests/recorder-diagnostics.test.mjs`.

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

Shopee trả `ErrorStreamSessionIsInit` (phiên nháp, chưa từng live) thì extension không bấm nút "Kết thúc" và không thử lại chatroom đó: người dùng có thể đang bấm **Bắt đầu**, và nút "Kết thúc" vừa hiện ra là của chính phiên vừa lên live.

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
| Thông tin lên live của brand | `GET /brands/{brand_id}/livestream/config` |
| URL/key đẩy luồng cho OBS | `PUT /brands/{brand_id}/obs/stream-config` `{server_url, stream_key}` (BE chỉ cho admin) |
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
      go-live-api.js       thông tin lên live của brand, gửi URL/key cho OBS
    auto/
      chatroom-auto.js     alarm 30s: tự gửi ChatroomID của tab live đang mở (attach_chatroom)
      pin-signal-auto.js   poll 2s tín hiệu pin của BE rồi pin trên trang live
      live-end-auto.js     tắt live: tới giờ kết thúc của lịch, hoặc BE yêu cầu (ended_chat_room_id)
    live/
      page-api.js          gọi webapi live.shopee.vn ngay trong tab live
      end-live.js          kết thúc live (API của trang, không được thì bấm nút)
      live-items.js        danh sách sản phẩm phiên live
      live-pin.js          pin sản phẩm lên live (POST /show)
      go-live.js           tự lên live: chuẩn bị phiên nháp, lấy URL/key, POST /live
    capture/
      chatroom.js          bắt ChatroomID bằng webRequest, đọc Resource Timing của trang
      page-capture.js      cookie + ChatroomID của tab hiện tại
      api-recorder.js      ghi API các trang Shopee gọi (chrome.debugger), dò luồng lên live
  popup/
    popup.html / popup.css
    index.js               chọn màn đăng nhập hoặc màn chính
    lib/                   rpc tới service worker, helper DOM
    views/                 login-view.js, main-view.js, products-view.js, recorder-view.js, go-live-view.js
```

## Cách lấy ChatroomID

Trang live tự gọi `chatroom-live.shopee.vn/api/v1/fetch/chatroom/<SPIM-…>/message`. Extension:

1. Bắt request đó ở mọi tab bằng `webRequest`, lưu theo tab (`chrome.storage.session`).
2. Nếu request chạy trước khi service worker khởi động, đọc lại Resource Timing của trang, kể cả iframe.
3. Khi bấm **Lấy ChatroomID** mà chưa có: chờ tối đa 15s cho lần gọi tiếp theo.

## Cookie

Extension lấy toàn bộ cookie của tab (kể cả `HttpOnly`) nhưng **chưa gửi BE** vì BE chưa có endpoint nhận cookie. Cookie đầy đủ chỉ được log ở console service worker (`chrome://extensions` → Livestream Connector → **service worker**). Popup chỉ hiện số lượng cookie. Khi gửi về BE, chỉ nên gửi `SPC_SC_SESSION` (xem `monitor-livestream/docs/shopee-cookie-flow.md`).

## Tự lên live theo lịch

BE bật `extension_go_live` cho brand (shop không dùng Shopee Open API). Bật **Tự lên live theo lịch** trong thẻ "Tự lên live" (mặc định bật). Service worker gọi `GET /live-schedules/active?brand_id=…&platform=shopee` mỗi 5s và làm bước pipeline đang chờ extension (`status = waiting_fe`):

1. Tới giờ lịch, BE giao `create_session`: extension chạy **Chuẩn bị** như nút tay. Lần này URL/key phải gửi được về BE, không thì báo lỗi. Xong thì `POST /live-schedules/{id}/tasks/{task_id}/complete-frontend` với `{ stream_config_source: "obs_stream_config", shopee_session_id, chat_room_id }`.
2. App OBS kết nối OBS, lấy URL/key ở `GET /obs/stream-config`, bắt đầu đẩy luồng.
3. BE giao `start_live_session`: extension kiểm tra phiên đã chuẩn bị đúng `shopee_session_id`, mở trang xem trước, chờ nút "Bắt đầu" bật (tối đa 45s), bấm, và xác nhận `/live` trả 200. Báo xong kèm `chat_room_id`, BE bắt đầu thu bình luận.
   ChatroomID báo về là cái trang live thật sự gọi (`SPIM-…`, bắt sau khi bấm), để BE thu bình luận và lúc tắt live tìm đúng tab.
4. Tới `expected_live_at` (giờ kết thúc ở BE), lịch sang `ending`: BE đóng phiên và trả `ended_chat_room_id` (kể cả khi phiên thu bình luận đã đóng trước đó); vòng 5s thấy lịch `ending` thì tắt live ngay, và trong lúc live do extension bật còn chạy thì cứ 10s (`GO_LIVE_END_CHECK_MS`) hỏi `manual_session_status` một lần, vì trạng thái `ending` chỉ kéo dài vài giây nên dễ bị lỡ (mục "Kết thúc live"; không tìm được tab theo ChatroomID thì dùng tab đã tự lên live). App dừng OBS ở bước `stop_obs_stream`. Việc tắt live chạy cả khi BE không bật đọc bình luận qua chatroom.

Lịch test nên dài ít nhất ~20 phút: BE chỉ thử lại một bước lỗi khi sau lần thử vẫn còn ≥ 15 phút trước giờ kết thúc.

Bước lỗi thì gọi `…/fail-frontend` và không thử lại lượt đó trong 60s. BE thử lại mỗi 60s trong 30 phút. Kết quả gần nhất hiện ở dòng dưới công tắc. Phải mở sẵn tab Kênh người bán (đã đăng nhập shop) trên máy có extension.

Mã lỗi gửi kèm (`src/shared/config.js`, `GO_LIVE_ERR_*`) để BE xử lý đúng:

- `EXTENSION_SESSION_STALE`: phiên đã chuẩn bị không còn là phiên nháp, chưa chuẩn bị, hoặc khác phiên lịch đang chờ → BE quay lại bước **Chuẩn bị** (phiên mới, key mới cho OBS).
- `EXTENSION_NO_STREAM`: không thấy nút "Bắt đầu" (Shopee chưa nhận luồng OBS) hoặc `/live` trả 200 mà phiên vẫn nháp → BE cho app làm lại các bước OBS rồi bấm lại.
- `EXTENSION_LIVE_ELSEWHERE` (đang live ở thiết bị khác), `EXTENSION_SELLER_TAB_MISSING` (chưa mở tab Kênh người bán / chưa đăng nhập Shopee Live), `EXTENSION_ITEM_SET_NOT_FOUND`, `EXTENSION_CONFIG_MISSING` (thiếu tiêu đề/ảnh bìa) → BE gửi cảnh báo ngay, vẫn thử lại.

Trước khi bấm "Bắt đầu", extension hỏi Shopee phiên đang thế nào. Lượt trước đã bấm (Shopee nhận `/live`) mà phiên đã rời trạng thái nháp thì báo xong luôn, không bấm lại và không báo phiên chết: chuẩn bị lại sẽ gửi key mới cho OBS và cắt sóng live đang chạy. Vì vậy **Chuẩn bị** cũng từ chối khi phiên extension đã bấm vẫn đang live. Sau khi bấm, extension chờ xác nhận lên sóng tối đa 40s (`LIVE_ON_AIR_CONFIRM_MS`).

Nút **Chuẩn bị** (bấm tay) bị chặn khi có lịch đã chuẩn bị phiên mà chưa lên live, vì phiên tay sẽ đè lên phiên của lịch.

Kiểm tra: `node --test tests/*.mjs` (`tests/go-live-start.test.mjs` mô phỏng các trường hợp khi bấm "Bắt đầu").

## Theo dõi bắt đầu / kết thúc live (kể cả bấm tay)

`src/background/capture/live-watch.js` nghe các request trang live.shopee.vn tự gọi, `POST …/session/<id>/live` và `POST …/session/<id>/end` (HTTP 200 coi là thành công):

- **Bắt đầu**: đúng phiên đã chuẩn bị thì ghi "đã bắt đầu"; phiên khác thì phiên đã chuẩn bị là đồ cũ, xoá đi.
- **Kết thúc** (người dùng bấm tay, hoặc extension tự tắt): xoá phiên đã chuẩn bị (URL/key của phiên đó đã chết), đánh dấu chatroom đã kết thúc, rồi báo BE. Lịch đang `live` thì `POST /live-schedules/{id}/end-now` (BE đóng phiên thu bình luận, app dừng OBS). Không có lịch thì `end_manual_session`. Lịch đã `ending` thì thôi.

Trước khi bấm **Bắt đầu live** (tay hoặc theo lịch), extension hỏi Shopee phiên nháp hiện tại. Nếu không còn là phiên đã chuẩn bị, extension xoá nó và báo bấm Chuẩn bị lại để lấy URL/key mới.
