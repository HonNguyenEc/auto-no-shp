// Giữ URL live theo tab; chỉ tự phục hồi Page Unavailable ngay sau Go Live thành công.
export function liveUrl(value) {
  try {
    const url = new URL(value);
    const id = url.searchParams.get("session");
    return url.origin === "https://live.shopee.vn" && url.pathname === "/pc/live" && /^\d+$/.test(id || "")
      ? `https://live.shopee.vn/pc/live?session=${id}` : "";
  } catch { return ""; }
}

const TRAFFIC_ERROR_PATH = "/verify/traffic/error";
const keyOf = (tabId) => `lastLiveUrl:${tabId}`;
const recoveryKey = (tabId) => `liveRecovery:${tabId}`;
const recovering = new Set();

export async function armLiveRecovery(tabId, value) {
  const url = liveUrl(value);
  if (!url) throw new Error("URL phiên live không hợp lệ.");
  await chrome.storage.session.set({
    [keyOf(tabId)]: url,
    [recoveryKey(tabId)]: { url, expiresAt: Date.now() + 60000, remaining: 2 },
  });
}

// Script tự chứa: chỉ nhận trang lỗi hiển thị, không tự vượt đăng nhập/xác minh.
function pageUnavailable() {
  const text = document.body?.innerText || "";
  return /\bPage Unavailable\b/i.test(text) && /Sorry, something went wrong/i.test(text);
}

export async function recoverLiveLocation(tabId) {
  if (recovering.has(tabId)) return;
  recovering.add(tabId);
  try {
    const key = recoveryKey(tabId);
    const saved = (await chrome.storage.session.get(key))[key];
    if (!saved) return;
    if (saved.expiresAt <= Date.now() || saved.remaining <= 0) {
      await chrome.storage.session.remove(key);
      return;
    }
    const tab = await chrome.tabs.get(tabId);
    if (tab.status !== "complete") return;
    const current = new URL(tab.url);
    if (current.protocol !== "https:" || !(current.hostname === "shopee.vn" || current.hostname.endsWith(".shopee.vn"))) return;
    // Trang lỗi chống crawl của Shopee (/verify/traffic/error, "Page Unavailable") không phải bước
    // xác minh: kéo về trang live được. Đăng nhập/captcha/xác minh khác thì không đụng tới.
    const trafficError = current.pathname === TRAFFIC_ERROR_PATH;
    if (!trafficError && /login|verify|captcha|challenge|authenticate/i.test(current.pathname)) return;
    const live = liveUrl(tab.url);
    if (live && live !== saved.url) {
      await chrome.storage.session.remove(key);
      return;
    }
    const [result] = await chrome.scripting.executeScript({ target: { tabId }, func: pageUnavailable });
    if (result?.result !== true) return;
    // Trang có thể đã đổi trong lúc script chạy: không kéo người dùng khỏi trang mới.
    const latest = await chrome.tabs.get(tabId);
    if (latest.url !== tab.url || latest.status !== "complete") return;
    await chrome.storage.session.set({ [key]: { ...saved, remaining: saved.remaining - 1 } });
    await chrome.tabs.update(tabId, { url: saved.url });
    console.log("[go-live] quay lại trang live sau Page Unavailable", { tabId, url: saved.url });
  } catch (e) {
    console.warn("[go-live] không phục hồi được trang live", e);
  } finally {
    recovering.delete(tabId);
  }
}

export async function getLiveLocations() {
  const tabs = await chrome.tabs.query({});
  const saved = await chrome.storage.session.get(tabs.map((tab) => keyOf(tab.id)));
  return tabs.flatMap((tab) => {
    const url = liveUrl(tab.url) || liveUrl(saved[keyOf(tab.id)]);
    return url ? [{ tabId: tab.id, url, away: !liveUrl(tab.url) }] : [];
  });
}

export async function restoreLiveLocation(tabId) {
  const saved = await chrome.storage.session.get(keyOf(tabId));
  const url = liveUrl(saved[keyOf(tabId)]);
  if (!url) throw new Error("Không có URL live đã lưu cho tab này.");
  await chrome.tabs.get(tabId); // Không mở tab mới nếu tab cũ đã bị đóng.
  await chrome.tabs.update(tabId, { url, active: true });
}

export function registerLiveLocations() {
  const remember = (tabId, url) => {
    const live = liveUrl(url);
    if (live) chrome.storage.session.set({ [keyOf(tabId)]: live }).catch(console.warn);
  };
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (info.url) remember(tabId, info.url);
    if (info.status === "complete" || info.url) void recoverLiveLocation(tabId);
  });
  chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove([keyOf(tabId), recoveryKey(tabId)]).catch(console.warn));
  chrome.tabs.query({ url: "https://live.shopee.vn/*" }).then((tabs) => {
    for (const tab of tabs) remember(tab.id, tab.url);
  }).catch(console.warn);
}