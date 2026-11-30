// Header `client-info` ("platform=…;device_id=…;language=…") mà chính trang live.shopee.vn gửi.
//
// Shopee gắn phiên live với thiết bị gửi request. Extension gọi webapi trong trang (page-api.js) mà
// tự đoán device_id (cookie) thì có thể khác device_id của trang: lúc bấm "Bắt đầu" (trang tự gọi
// /live bằng device_id của nó) Shopee báo "Tài khoản của bạn đang thực hiện livestream trên một thiết
// bị khác". Nên bắt header thật của trang và dùng y nguyên cho request của extension.
//
// Request của chính extension cũng đi qua webRequest: không ghi lại lúc extension đang gọi, để giá
// trị đoán không đè lên giá trị thật.

import { LIVE_WEBAPI_PATTERN } from "../../shared/config.js";

const KEY = "liveClientInfo";
const HEADER = "client-info";
const DEVICE_RX = /(?:^|;)\s*device_id=([^;]*)/;

let ownInFlight = 0;

// page-api.js bọc mỗi lần gọi webapi bằng hai lần gọi này.
export function beginOwnRequest() {
  ownInFlight += 1;
}

export function endOwnRequest() {
  ownInFlight = Math.max(0, ownInFlight - 1);
}

export function registerClientInfoCapture() {
  chrome.webRequest.onSendHeaders.addListener(
    (d) => {
      if (d.tabId < 0 || ownInFlight > 0) return;
      const header = (d.requestHeaders || []).find((h) => h.name.toLowerCase() === HEADER);
      if (header?.value) chrome.storage.session.set({ [KEY]: header.value });
    },
    { urls: [LIVE_WEBAPI_PATTERN] },
    ["requestHeaders", "extraHeaders"]
  );
}

// → giá trị `client-info` trang gửi gần nhất, hoặc "" nếu chưa bắt được.
export async function getPageClientInfo() {
  return (await chrome.storage.session.get(KEY))[KEY] || "";
}

// → device_id trong `client-info` của trang, hoặc "".
export async function getPageDeviceId() {
  const m = DEVICE_RX.exec(await getPageClientInfo());
  return m ? m[1].trim() : "";
}
