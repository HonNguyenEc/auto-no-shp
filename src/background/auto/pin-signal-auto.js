// Pin theo BE: phiên chatroom (manual) không gọi được API pin của Shopee, nên BE lưu
// quyết định pin thành tín hiệu; extension đọc GET .../pin-signal mỗi 2s và pin
// sản phẩm trên trang live đang phát đúng chatroom đó (POST /show, xem live-pin.js).
// Tín hiệu video cho app OBS là key riêng ở BE, không bị đụng tới.
//
// Vòng poll chạy trong service worker khi có tab live Shopee đang mở; mỗi vòng gọi API
// của extension nên service worker không bị tắt. Alarm 30s khởi động lại vòng poll nếu
// Chrome vẫn tắt service worker.

import {
  LIVE_TAB_PATTERN,
  PIN_ALARM,
  PIN_ERROR_BACKOFF_MS,
  PIN_POLL_MS,
  PIN_SIGNAL_MAX_AGE_MS,
} from "../../shared/config.js";
import { getPrefs, getSession, setPinReport, setPrefs } from "../../shared/storage.js";
import { consumePinSignal } from "../api/pin-signal-api.js";
import { findTabByChatroom } from "../capture/chatroom.js";
import { pinLiveItem } from "../live/live-pin.js";
import { sessionIdOf } from "../live/page-api.js";
import { liveUrl } from "../live/live-location.js";

let running = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// → brandId nếu nên poll, không thì "".
async function pollTarget() {
  const [session, prefs, tabs] = await Promise.all([
    getSession(),
    getPrefs(),
    chrome.tabs.query({ url: LIVE_TAB_PATTERN }),
  ]);
  if (!session?.accessToken || !prefs.autoPin || !prefs.brandId) return "";
  return tabs.some((t) => liveUrl(t.url)) ? prefs.brandId : "";
}

async function handleSignal(brandId, signal) {
  const { item_id: itemId, chat_room_id: chatroomId, created_at: createdAt } = signal;
  const age = Date.now() - new Date(createdAt).getTime();
  if (age > PIN_SIGNAL_MAX_AGE_MS) {
    await setPinReport({ brandId, itemId, ok: false, detail: `Bỏ tín hiệu cũ ${Math.round(age / 1000)}s` });
    return;
  }

  // Chỉ pin trên tab đang phát đúng chatroom BE đang thu, không bao giờ pin nhầm shop khác.
  const tab = await findTabByChatroom(chatroomId);
  const sessionId = tab ? sessionIdOf(tab.url) : "";
  if (!tab || !sessionId) {
    await setPinReport({ brandId, itemId, ok: false, detail: `Không thấy tab trang live của chatroom ${chatroomId}` });
    return;
  }

  try {
    const res = await pinLiveItem(itemId, { brandId, tab: { tabId: tab.id, sessionId }, refetch: true });
    await setPinReport({ brandId, itemId, name: res.name, ok: true, detail: `Phiên ${sessionId}` });
  } catch (e) {
    // Bản client thử nghiệm: không lặp request nếu kết quả chưa rõ hoặc Shopee chặn.
    await setPrefs({ autoPin: false });
    await setPinReport({ brandId, itemId, ok: false, detail: `Đã tắt Pin theo BE: ${e.message}. Kiểm tra Shopee trước khi bật lại.` });
  }
}

// → số ms chờ trước vòng sau.
async function tick(brandId) {
  let signal;
  try {
    signal = await consumePinSignal(brandId);
  } catch (e) {
    // 401 sau khi refresh hỏng thì phiên đã bị xoá và vòng sau tự dừng; lỗi khác thì giãn ra.
    console.warn("[pin-auto] đọc tín hiệu lỗi:", e.message);
    await setPinReport({ brandId, ok: false, detail: `Đọc tín hiệu pin lỗi: ${e.message}` });
    return PIN_ERROR_BACKOFF_MS;
  }
  if (signal) {
    console.log("[pin-auto]", { brandId, ...signal });
    await handleSignal(brandId, signal);
  }
  return PIN_POLL_MS;
}

export async function ensurePinLoop() {
  if (running) return;
  running = true;
  try {
    for (let brandId = await pollTarget(); brandId; brandId = await pollTarget()) {
      await sleep(await tick(brandId));
    }
  } finally {
    running = false;
  }
}

export function registerPinSignalAuto() {
  chrome.alarms.create(PIN_ALARM, { periodInMinutes: 0.5 });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === PIN_ALARM) ensurePinLoop();
  });
  // Mở tab live hoặc tab chuyển sang trang live: bắt đầu ngay, không chờ alarm.
  chrome.tabs.onUpdated.addListener((_tabId, info, tab) => {
    if (info.status === "complete" && sessionIdOf(tab.url || "")) ensurePinLoop();
  });
  ensurePinLoop();
}
