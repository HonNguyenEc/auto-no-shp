// Loại message popup → service worker.
export const MSG = Object.freeze({
  GET_STATE: "auth/state",
  LOGIN: "auth/login",
  LOGOUT: "auth/logout",
  LIST_BRANDS: "brands/list",
  LIST_SCHEDULES: "schedules/list",
  LIVE_FIND_END: "live/find-end",
  LIVE_END: "live/end",
  LIVE_ITEMS_GET: "live/items-get",
  LIVE_ITEMS_FETCH: "live/items-fetch",
  LIVE_ITEM_PIN: "live/item-pin",
  PIN_AUTO_GET: "pin-auto/get",
  PIN_AUTO_SET: "pin-auto/set",
  CAPTURE_TAB: "capture/tab",
  MANUAL_STATUS: "manual/status",
  MANUAL_START: "manual/start",
  MANUAL_END: "manual/end",
  CHATROOM_ATTACH: "chatroom/attach",
  AUTO_GET: "auto/get",
  AUTO_SET: "auto/set",
  AUTO_RUN: "auto/run",
});

export const ERR_AUTH_EXPIRED = "AUTH_EXPIRED";
