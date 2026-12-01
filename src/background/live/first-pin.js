// Pin sản phẩm đầu tiên trong giỏ mỗi khi một phiên vừa lên live, bất kể lên bằng cách nào:
//   - lịch tự lên live / bấm "Bắt đầu" trên popup: go-live.js (finishStart) gọi pinFirstOnce.
//   - bấm "Bắt đầu" thẳng trên trang Shopee: live-watch.js thấy POST …/live thì gọi markLiveStarted;
//     trang tự chuyển sang trang live, tải xong thì pin ở đây.
// Pin xong (được hay không) thì báo BE gửi noti "lên live thành công" kèm link share — trừ phiên
// của lịch: lịch đã giữ phiên trước khi bấm (claimScheduleNotice) và báo qua complete-frontend.
// Hai đường có thể cùng chạy cho một phiên (extension bấm nút thì live-watch cũng thấy request),
// nên mỗi phiên chỉ pin một lần: nhớ trong bộ nhớ (đang làm) và chrome.storage.session (đã xong).

import { LIVE_SHARE_URL } from "../../shared/config.js";
import { getPrefs, getSession, setPinReport } from "../../shared/storage.js";
import { reportLiveStarted } from "../api/manual-session-api.js";
import { getChatroomId } from "../capture/chatroom.js";
import { liveUrl } from "./live-location.js";
import { pinFirstLiveItem } from "./live-pin.js";

const PENDING_MAX_AGE_MS = 5 * 60 * 1000; // lên live rồi mà 5 phút chưa thấy trang live thì thôi
const RETRY_DELAY_MS = 3000; // giỏ của phiên vừa lên live có thể chưa trả kịp
const SETTLE_MS = 8000; // chờ trang live tự tải xong dữ liệu trước khi extension gọi API
const keyOf = (sessionId) => `firstPin:${sessionId}`;
const noticeKey = (sessionId) => `liveNotice:${sessionId}`; // "schedule" | "sent"
const inFlight = new Map(); // sessionId → Promise kết quả

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sessionOf = (url) => {
  const live = liveUrl(url);
  return live ? new URL(live).searchParams.get("session") : "";
};

async function readState(sessionId) {
  return (await chrome.storage.session.get(keyOf(sessionId)))[keyOf(sessionId)] || null;
}

async function pinWithRetry(brandId, tab) {
  try {
    return await pinFirstLiveItem({ brandId, tab });
  } catch (e) {
    console.warn("[first-pin] lần đầu lỗi, thử lại", { sessionId: tab.sessionId, error: e.message });
    await sleep(RETRY_DELAY_MS);
    return pinFirstLiveItem({ brandId, tab });
  }
}

// Lịch sắp bấm "Bắt đầu" cho phiên này: noti đi qua complete-frontend, không báo lần nữa ở đây.
export async function claimScheduleNotice(sessionId) {
  if (sessionId) await chrome.storage.session.set({ [noticeKey(sessionId)]: "schedule" });
}

// Báo BE live bấm tay đã lên sóng, mỗi phiên một lần. Lỗi chỉ ghi log: live vẫn đang chạy.
async function sendLiveNotice(brand, tabId, sessionId, pin) {
  const key = noticeKey(sessionId);
  if ((await chrome.storage.session.get(key))[key]) return;
  if (!brand || !(await getSession())?.accessToken) return;
  // Đánh dấu trước khi gọi: thà thiếu một noti còn hơn gửi trùng khi gọi lại giữa chừng.
  await chrome.storage.session.set({ [key]: "sent" });
  try {
    await reportLiveStarted(brand, {
      shopee_session_id: sessionId,
      // BE dùng chatroom này để xoá lệnh tắt cũ cùng chatroom (Shopee dùng lại chatroom cho live mới):
      // chờ trang gọi chatroom một lúc nếu chưa bắt được.
      chat_room_id: (await getChatroomId(tabId, 15000).catch(() => "")) || "",
      share_url: LIVE_SHARE_URL(sessionId),
      pinned_item_id: pin.itemId || "",
      pinned_item_name: String(pin.name || "").slice(0, 255),
      pin_error: String(pin.error || "").slice(0, 500),
    });
    console.log("[first-pin] đã báo BE lên live (bấm tay)", { sessionId });
  } catch (e) {
    console.warn("[first-pin] không báo được BE lên live", { sessionId, error: e.message });
  }
}

// Tab đang ở trang live (đã tải xong) của đúng phiên này?
async function onLivePage(tabId, sessionId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return tab?.status === "complete" && sessionOf(tab.url) === sessionId;
}

async function run(tabId, sessionId, brandId) {
  // Không gọi API ngay lúc trang vừa chuyển sang trang live: request chen vào lúc SDK của trang chưa
  // sẵn sàng dễ bị Shopee chặn (đẩy tab sang trang lỗi chống crawl). Chờ trang ổn định rồi xem lại.
  await sleep(SETTLE_MS);
  if (!(await onLivePage(tabId, sessionId))) {
    // Chưa ở trang live (đang bị đẩy sang trang lỗi, đang phục hồi): để chờ, trang live tải xong thì pin.
    await chrome.storage.session.set({ [keyOf(sessionId)]: { state: "pending", at: Date.now() } });
    console.log("[first-pin] tab chưa ở trang live, chờ trang live tải xong", { sessionId });
    return { error: "Tab chưa ở trang live, sẽ pin khi trang live tải xong" };
  }
  const brand = brandId || (await getPrefs()).brandId;
  const pin = await pinOnce(tabId, sessionId, brand);
  await sendLiveNotice(brand, tabId, sessionId, pin);
  return pin;
}

async function pinOnce(tabId, sessionId, brand) {
  try {
    if (!brand) throw new Error("Chưa chọn brand");
    const res = await pinWithRetry(brand, { tabId, sessionId });
    await chrome.storage.session.set({ [keyOf(sessionId)]: { state: "done", itemId: res.itemId, name: res.name } });
    await setPinReport({ brandId: brand, itemId: res.itemId, name: res.name, ok: true, detail: `Pin sản phẩm đầu khi lên live, phiên ${sessionId}` });
    console.log("[first-pin] đã pin sản phẩm đầu", { sessionId, itemId: res.itemId });
    return { itemId: res.itemId, name: res.name };
  } catch (e) {
    // Không thử lại nữa: tránh gọi API pin lặp lại khi chưa rõ Shopee đã nhận hay chưa.
    await chrome.storage.session.set({ [keyOf(sessionId)]: { state: "failed", error: e.message } });
    await setPinReport({ brandId: brand, ok: false, detail: `Lên live nhưng chưa pin được sản phẩm đầu (phiên ${sessionId}): ${e.message}` });
    console.warn("[first-pin] không pin được sản phẩm đầu", { sessionId, error: e.message });
    return { error: e.message };
  }
}

// Pin sản phẩm đầu của phiên `sessionId` trên tab live `tabId`, mỗi phiên một lần.
// → { itemId, name } | { error }
export async function pinFirstOnce(tabId, sessionId, brandId = "") {
  if (inFlight.has(sessionId)) return inFlight.get(sessionId);
  const job = (async () => {
    const state = await readState(sessionId);
    if (state?.state === "done") return { itemId: state.itemId, name: state.name };
    if (state?.state === "failed") return { error: state.error };
    return run(tabId, sessionId, brandId);
  })();
  inFlight.set(sessionId, job);
  try {
    return await job;
  } finally {
    inFlight.delete(sessionId);
  }
}

// Shopee vừa nhận lệnh lên live của phiên `sessionId` (từ request của trang). Chỉ ghi "đang chờ":
// pin khi trang live tải xong (registerFirstPin), không chen request vào lúc trang đang chuyển.
// Trang chuyển sang trang live bằng pushState (không tải lại) thì không có sự kiện "complete" mới,
// nên vẫn thử một lần (run tự chờ trang ổn định và xem lại có đúng trang live không).
export async function markLiveStarted(tabId, sessionId) {
  const state = await readState(sessionId);
  if (state) return;
  await chrome.storage.session.set({ [keyOf(sessionId)]: { state: "pending", at: Date.now() } });
  if (tabId >= 0) await pinFirstOnce(tabId, sessionId);
}

export function registerFirstPin() {
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.status !== "complete") return;
    const sessionId = sessionOf(tab.url);
    if (!sessionId) return;
    readState(sessionId)
      .then((state) => {
        if (state?.state !== "pending") return;
        if (Date.now() - state.at > PENDING_MAX_AGE_MS) return chrome.storage.session.remove(keyOf(sessionId));
        return pinFirstOnce(tabId, sessionId);
      })
      .catch((e) => console.warn("[first-pin]", e.message));
  });
}
