import { AUTO_ALARM, AUTO_CAPTURE_MAX_AGE_MS, AUTO_PERIOD_MINUTES } from "../../shared/config.js";
import { getPrefs, getSession, setAutoReport } from "../../shared/storage.js";
import { attachChatroom, getManualStatus } from "../api/manual-session-api.js";
import { getLatestChatroom } from "../capture/chatroom.js";
import { sessionIdOf } from "../live/page-api.js";
import { isEndedChatroom, maybeEndLive } from "./live-end-auto.js";

// Tự gửi ChatroomID về BE cho brand đang chọn, không cần lịch live.
// BE quyết định brand có đọc bình luận qua chatroom không (prefer_chatroom_comments,
// hoặc mọi shop khi BE tắt IS_API_SHP). Mỗi 30s: có tab Shopee đang gọi API bình luận
// → POST attach_chatroom nếu BE chưa đọc đúng chatroom đó.
// BE kết thúc phiên (admin bấm kết thúc / lịch tới giờ) thì tắt live đó (live-end-auto.js).

let running = false;

export function registerChatroomAuto() {
  chrome.alarms.create(AUTO_ALARM, { periodInMinutes: AUTO_PERIOD_MINUTES });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === AUTO_ALARM) runAutoOnce().catch((e) => console.warn("[auto]", e.message));
  });
}

async function report(brandId, state, detail = "") {
  await setAutoReport({ brandId, state, detail });
}

// Chạy một vòng; trả kết quả để popup có thể bấm "Kiểm tra ngay".
export async function runAutoOnce() {
  if (running) return null;
  running = true;
  try {
    return await tick();
  } catch (e) {
    const { brandId } = await getPrefs();
    await report(brandId, "error", e.message);
    throw e;
  } finally {
    running = false;
  }
}

async function tick() {
  const [session, prefs] = await Promise.all([getSession(), getPrefs()]);
  if (!session?.accessToken || !prefs.brandId || !prefs.autoChatroom) return null;
  const brandId = prefs.brandId;

  const status = await getManualStatus(brandId);
  // Tắt live trước mọi điều kiện khác: brand lên live bằng extension (extension_go_live) vẫn
  // phải tắt được dù BE không bật đọc bình luận qua chatroom.
  const ended = await maybeEndLive(brandId, status);
  if (ended) {
    await report(brandId, ended.state, ended.detail);
    return null;
  }
  if (!status.prefer_chatroom_comments) {
    await report(brandId, "off", "BE chưa bật đọc bình luận qua chatroom cho brand này");
    return null;
  }

  const latest = await getLatestChatroom(AUTO_CAPTURE_MAX_AGE_MS);
  // Phiên của tab đang phát chatroom này: cùng chatroom có thể là live mới (Shopee dùng lại chatroom).
  const latestSession = latest ? await chrome.tabs.get(latest.tabId).then((t) => sessionIdOf(t.url || ""), () => "") : "";
  if (latest && (await isEndedChatroom(latest.chatroomId, status, latestSession))) {
    await report(brandId, "idle", `Live ${latest.chatroomId} đã kết thúc`);
    return null;
  }
  if (!latest) {
    await report(brandId, "waiting", "Mở trang live Shopee (phần bình luận) để bắt ChatroomID");
    return null;
  }
  if (status.chat_room_id === latest.chatroomId && (status.api_session_active || status.active)) {
    await report(brandId, "ok", `BE đang đọc ${latest.chatroomId}`);
    return null;
  }

  const res = await attachChatroom(brandId, latest.chatroomId);
  const how = res.mode === "api_session" ? `phiên API ${res.session_id}` : "phiên manual";
  await report(brandId, "ok", `Đã gửi ${res.chat_room_id} → ${how}`);
  return res;
}
