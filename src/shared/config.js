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
export const LIVE_END_PATH = (sessionId) => `/webapi/v1/session/${encodeURIComponent(sessionId)}/end`;
export const LIVE_END_URL_PATTERN = "*://live.shopee.vn/webapi/v1/session/*/end";
export const LIVE_END_WAIT_MS = 15000;

// Sản phẩm trong giỏ của phiên live (dùng cho pin):
//   GET https://live.shopee.vn/webapi/v1/session/<id>/host/items?visible=true&offset=0&limit=1000
export const LIVE_ITEMS_PAGE_SIZE = 1000;
export const LIVE_ITEMS_MAX_PAGES = 10;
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
