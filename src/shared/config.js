// Backend auto_lives. Thêm môi trường mới thì thêm cả host vào host_permissions trong manifest.json.
export const BACKENDS = [
  { label: "Production", url: "https://auto-live-backend.ecentric.vn" },
  { label: "Dev", url: "https://auto-live-backend-dev.ecentric.vn" },
  { label: "Local :8000", url: "http://localhost:8000" },
  { label: "Local :8006", url: "http://localhost:8006" },
];
export const DEFAULT_BACKEND_URL = BACKENDS[0].url;

export const API_PREFIX = "/api/v1";
export const REQUEST_TIMEOUT_MS = 30000;

export const TIMEZONE = "Asia/Ho_Chi_Minh";
export const SCHEDULE_PAGE_SIZE = 100;

// ChatroomID nằm trong URL API comment mà trang live tự gọi:
//   https://chatroom-live.shopee.vn/api/v1/fetch/chatroom/<SPIM-...>/message
export const CHATROOM_URL_PATTERN = "*://chatroom-live.shopee.vn/*";
export const CHATROOM_RX = /\/chatroom\/([^/?#]+)\/message/;
export const CHATROOM_WAIT_MS = 15000;
export const SHOPEE_PAGE_RX = /^https?:\/\/([^/]+\.)?shopee\.vn\//;

// Kết thúc live: trang live.shopee.vn/pc/live?session=<id> gọi
//   POST https://live.shopee.vn/webapi/v1/session/<id>/end
export const LIVE_TAB_PATTERN = "*://live.shopee.vn/*";
// Webapi của trang live (bắt header client-info thật của trang, xem capture/client-info.js).
export const LIVE_WEBAPI_PATTERN = "*://live.shopee.vn/webapi/*";
export const LIVE_END_PATH = (sessionId) => `/webapi/v1/session/${encodeURIComponent(sessionId)}/end`;
export const LIVE_END_URL_PATTERN = "*://live.shopee.vn/webapi/v1/session/*/end";
export const LIVE_END_WAIT_MS = 15000;

// Sản phẩm trong giỏ của phiên live (dùng cho pin):
//   GET https://live.shopee.vn/webapi/v1/session/<id>/host/items?visible=true&offset=0&limit=1000
export const LIVE_ITEMS_PAGE_SIZE = 1000;
export const LIVE_ITEMS_MAX_PAGES = 10;
// Nhớ bộ sản phẩm (active_item_set_id) của brand bấy lâu trước khi hỏi lại BE.
export const LIVE_ITEMS_SET_CACHE_MS = 60000;
export const LIVE_ITEMS_PATH = (sessionId, offset, limit) =>
  `/webapi/v1/session/${encodeURIComponent(sessionId)}/host/items?visible=true&offset=${offset}&limit=${limit}`;

// Pin (hiện) sản phẩm trên live:
//   POST https://live.shopee.vn/webapi/v1/session/<id>/show   body { item: "<JSON string của sản phẩm>" }
export const LIVE_SHOW_PATH = (sessionId) => `/webapi/v1/session/${encodeURIComponent(sessionId)}/show`;

// Pin theo BE: BE (phiên chatroom) quyết định pin sản phẩm nào, extension đọc
// GET /brands/{brand_id}/livestream/pin-signal rồi pin trên trang live.
export const PIN_POLL_MS = 2000;
export const PIN_ERROR_BACKOFF_MS = 15000;
export const PIN_ALARM = "pin-signal";
// Tín hiệu cũ hơn ngưỡng này thì bỏ (BE giữ tối đa 30s).
export const PIN_SIGNAL_MAX_AGE_MS = 30000;

// Tự lấy ChatroomID (BE bật đọc bình luận qua chatroom cho brand).
export const AUTO_ALARM = "auto-chatroom";
export const AUTO_PERIOD_MINUTES = 0.5; // Chrome cho phép tối thiểu 30s
// ChatroomID chỉ dùng khi trang vẫn đang gọi API bình luận gần đây.
export const AUTO_CAPTURE_MAX_AGE_MS = 60000;

// Tắt live: chính là tới giờ kết thúc của lịch; phụ là lệnh từ BE (ended_chat_room_id).
export const PLATFORM_SHOPEE = "shopee";
export const AUTO_SCHEDULE_CACHE_MS = 5 * 60000;
// Quá giờ kết thúc bấy lâu mà chưa tắt được thì thôi, để người vận hành tự xử lý.
export const AUTO_END_MAX_LATE_MS = 30 * 60000;
export const AUTO_SKIP_END_STATUSES = ["cancelled"];
// Số lần thử tắt một live, mỗi lần một vòng 30s.
export const AUTO_END_MAX_ATTEMPTS = 3;
// Giữ dấu "đã kết thúc" của chatroom bấy lâu rồi xoá.
export const AUTO_ENDED_KEEP_MS = 2 * 24 * 3600000;

// Ghi API Shopee (dò luồng lên live): chỉ request XHR/fetch tới API của các trang *.shopee.vn,
// bỏ log/tracking và API bình luận (poll liên tục).
export const RECORD_URL_RX = /^https:\/\/(?!chatroom-live\.)([^/]+\.)?shopee\.vn\/(api|webapi)\//;
export const RECORD_EXCLUDE_RX =
  /\/(event|event_batch|report[a-z_]*|collect|log|tracking|timestamp|metrics?|heartbeat)(\?|\/|$)/i;
export const RECORD_MAX_ENTRIES = 400;
export const RECORD_BODY_MAX_CHARS = 30000;

// Tự lên live, gọi trong tab live.shopee.vn như trang tự làm (dò bằng Ghi API Shopee):
//   GET  /webapi/v1/session                          phiên nháp hiện tại (Shopee tự tạo, status 0)
//   PUT  /webapi/v1/session/<id>                     tiêu đề, ảnh bìa, mô tả, is_test
//   GET  /webapi/v1/session/<id>/product_set         bộ sản phẩm của shop
//   POST /webapi/v1/session/<id>/product_set/attach  { set_id: [<id>] }
//   (trang còn gọi PUT …/items để lưu giỏ, nhưng API đó cần chữ ký của app; attach đã lưu giỏ rồi)
//   URL/key đẩy luồng và bắt đầu live: để trang xem trước /pc/preview?session=<id> tự gọi
//   (preview, POST /live cần chữ ký của app live; gọi thiếu chữ ký bị Shopee coi là phần mềm lạ).
export const LIVE_ORIGIN = "https://live.shopee.vn";
export const LIVE_SESSION_PATH = "/webapi/v1/session";
const sessionPath = (id) => `/webapi/v1/session/${encodeURIComponent(id)}`;
export const LIVE_SESSION_UPDATE_PATH = sessionPath;
export const LIVE_PRODUCT_SET_PATH = (id, offset, limit) => `${sessionPath(id)}/product_set?keyword=&offset=${offset}&limit=${limit}`;
export const LIVE_PRODUCT_SET_ATTACH_PATH = (id) => `${sessionPath(id)}/product_set/attach`;
// Toàn bộ giỏ (không lọc visible), trang gọi trước khi lưu giỏ.
export const LIVE_CART_PATH = (id, offset, limit) => `${sessionPath(id)}/host/items?session=${encodeURIComponent(id)}&limit=${limit}&offset=${offset}`;
export const LIVE_PREVIEW_PAGE_URL = (id) => `${LIVE_ORIGIN}/pc/preview?session=${encodeURIComponent(id)}`;
export const LIVE_START_URL_PATTERN = "*://live.shopee.vn/webapi/v1/session/*/live";
export const LIVE_START_WAIT_MS = 15000;
export const LIVE_PAGE_URL = (id) => `${LIVE_ORIGIN}/pc/live?session=${encodeURIComponent(id)}`;
// Link "Chia sẻ" của phiên live, người xem mở được (cùng mẫu BE dùng cho noti của shop Open API).
export const LIVE_SHARE_URL = (id) => `${LIVE_ORIGIN}/share?from=live&session=${encodeURIComponent(id)}`;
export const LIVE_PRODUCT_SET_PAGE_SIZE = 20;
// Chưa có tab live.shopee.vn: mở trang thiết lập (như nút "Bắt đầu Livestream" ở Kênh người bán).
export const SELLER_LIVE_LIST_URL = "https://banhang.shopee.vn/creator-center/insight/live/list";
export const SELLER_CENTER_TAB_PATTERN = "*://banhang.shopee.vn/*";
export const LIVE_SETUP_URL = `${LIVE_ORIGIN}/pc/setup?from=seller_center`;
export const LIVE_SETUP_LOAD_TIMEOUT_MS = 30000;
export const LIVE_SETUP_SETTLE_MS = 2500;
// Trạng thái phiên Shopee: 0 nháp (chưa live), 1 đang live, 2 đã kết thúc.
export const LIVE_STATUS_DRAFT = 0;
export const LIVE_STATUS_LIVE = 1;
// POST /end lên phiên chưa bắt đầu live.
export const SHOPEE_ERR_SESSION_INIT = 3000057;

// Nút "Bắt đầu" của trang xem trước chỉ bật khi Shopee đã nhận luồng của OBS.
export const LIVE_START_BUTTON_WAIT_MS = 45000;
// Sau khi bấm Bắt đầu: hỏi lại Shopee phiên đã rời trạng thái nháp chưa, tối đa bấy lâu. Ngắn quá
// thì live đã lên mà vẫn báo lỗi về BE.
export const LIVE_ON_AIR_CONFIRM_MS = 40000;
export const LIVE_ON_AIR_POLL_MS = 1000;

// Tự lên live theo lịch (BE bật extension_go_live cho brand, shop không Open API). Pipeline lịch
// của BE giao hai bước cho extension (status waiting_fe), đọc ở GET /live-schedules/active:
//   create_session      chuẩn bị phiên nháp, gắn bộ sản phẩm, đọc URL/key → PUT /obs/stream-config
//   start_live_session  OBS đã đẩy luồng (app làm các bước OBS) → bấm "Bắt đầu"
// Xong thì POST …/tasks/<id>/complete-frontend, lỗi thì …/fail-frontend (BE tự thử lại).
export const GO_LIVE_ALARM = "go-live";
// Canh lệnh tắt live của BE (ended_chat_room_id) mỗi GO_LIVE_END_CHECK_MS khi có tab live mở.
export const LIVE_END_WATCH_ALARM = "live-end-watch";
export const GO_LIVE_POLL_MS = 5000;
export const GO_LIVE_ERROR_BACKOFF_MS = 15000;
// Đang có live do extension bật: hỏi lệnh tắt của BE (ended_chat_room_id) mỗi bấy lâu.
export const GO_LIVE_END_CHECK_MS = 10000;
// Bước vừa lỗi thì chờ BE giao lại, không thử lại ngay trên cùng lượt.
export const GO_LIVE_TASK_COOLDOWN_MS = 60000;
export const TASK_STATUS_WAITING_FE = "waiting_fe";
export const TASK_STATUS_DONE = "done";
// Lịch đã qua giờ kết thúc, BE đang chạy các bước kết thúc (đóng phiên, dừng OBS).
export const SCHEDULE_STATUS_ENDING = "ending";
export const SCHEDULE_STATUS_LIVE = "live";
export const GO_LIVE_TASK_PREPARE = "create_session";
export const GO_LIVE_TASK_START = "start_live_session";
// Báo app OBS lấy URL/key ở stream-config (không có session detail của Open API).
export const STREAM_CONFIG_SOURCE_OBS = "obs_stream_config";
export const GO_LIVE_ERR_PREPARE = "EXTENSION_PREPARE_FAILED";
export const GO_LIVE_ERR_START = "EXTENSION_START_FAILED";
// Mã lỗi riêng để BE xử lý đúng (BE: PIPELINE_REWIND_TASK_BY_ERROR_CODE, OPERATOR_ACTION_ERROR_CODES):
// - BE quay lại bước trước rồi chạy lại từ đó, vì bấm lại riêng bước "Bắt đầu" không qua được:
//   phiên đã chuẩn bị chết (key cũ) → chuẩn bị lại; Shopee không nhận luồng → làm lại các bước OBS.
export const GO_LIVE_ERR_SESSION_STALE = "EXTENSION_SESSION_STALE";
export const GO_LIVE_ERR_NO_STREAM = "EXTENSION_NO_STREAM";
// - Cần người xử lý: BE báo ngay từ lần lỗi đầu, vẫn thử lại tiếp.
export const GO_LIVE_ERR_LIVE_ELSEWHERE = "EXTENSION_LIVE_ELSEWHERE";
export const GO_LIVE_ERR_SELLER_TAB_MISSING = "EXTENSION_SELLER_TAB_MISSING";
export const GO_LIVE_ERR_ITEM_SET_NOT_FOUND = "EXTENSION_ITEM_SET_NOT_FOUND";
export const GO_LIVE_ERR_CONFIG_MISSING = "EXTENSION_CONFIG_MISSING";
// Toast Shopee khi tài khoản đang live ở nơi khác.
export const LIVE_ELSEWHERE_NOTICE_RX = /thiết bị khác|another device|đang (thực hiện )?livestream/i;
// Lỗi gửi về BE dài quá thì cắt.
export const GO_LIVE_ERROR_MAX_CHARS = 500;
