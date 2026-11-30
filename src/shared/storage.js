import { AUTO_ENDED_KEEP_MS, DEFAULT_BACKEND_URL } from "./config.js";

// session: { backendUrl, accessToken, refreshToken, user } — không lưu mật khẩu.
// prefs:   { backendUrl, brandId, autoChatroom } — lựa chọn của người dùng, giữ cả sau khi đăng xuất.
// autoReport: kết quả lần tự lấy ChatroomID gần nhất (hiện ở popup).
const KEY_SESSION = "session";
const KEY_PREFS = "prefs";
const KEY_AUTO_REPORT = "autoReport";
// autoEnded: { chatrooms: { [chatroomId]: { at, ended, attempts } } } — live đã (thử) kết thúc.
const KEY_AUTO_ENDED = "autoEnded";
// liveItems: { sessionId, fetchedAt, products: [{ itemId, shopId, name, image, ... }] }
// — danh sách sản phẩm lấy lần gần nhất từ trang live, dùng cho pin.
const KEY_LIVE_ITEMS = "liveItems";
// pinReport: lần pin theo BE gần nhất { brandId, itemId, name, ok, detail, at } (hiện ở popup).
const KEY_PIN_REPORT = "pinReport";

export async function getPinReport() {
  return (await chrome.storage.local.get(KEY_PIN_REPORT))[KEY_PIN_REPORT] || null;
}

export async function setPinReport(report) {
  await chrome.storage.local.set({ [KEY_PIN_REPORT]: { ...report, at: new Date().toISOString() } });
}

export async function getLiveItems() {
  return (await chrome.storage.local.get(KEY_LIVE_ITEMS))[KEY_LIVE_ITEMS] || null;
}

export async function setLiveItems(value) {
  await chrome.storage.local.set({ [KEY_LIVE_ITEMS]: value });
}

export async function getSession() {
  return (await chrome.storage.local.get(KEY_SESSION))[KEY_SESSION] || null;
}

export async function setSession(session) {
  await chrome.storage.local.set({ [KEY_SESSION]: session });
}

export async function saveTokens(accessToken, refreshToken) {
  const session = await getSession();
  if (!session) return;
  await setSession({ ...session, accessToken, refreshToken });
}

export async function clearSession() {
  await chrome.storage.local.remove(KEY_SESSION);
}

export async function getPrefs() {
  const prefs = (await chrome.storage.local.get(KEY_PREFS))[KEY_PREFS] || {};
  return { backendUrl: DEFAULT_BACKEND_URL, brandId: "", autoChatroom: true, autoPin: true, ...prefs };
}

export async function setPrefs(partial) {
  const prefs = await getPrefs();
  await chrome.storage.local.set({ [KEY_PREFS]: { ...prefs, ...partial } });
}

export async function getAutoReport() {
  return (await chrome.storage.local.get(KEY_AUTO_REPORT))[KEY_AUTO_REPORT] || null;
}

export async function setAutoReport(report) {
  await chrome.storage.local.set({ [KEY_AUTO_REPORT]: { ...report, at: new Date().toISOString() } });
}

export async function getAutoEnded() {
  const raw = (await chrome.storage.local.get(KEY_AUTO_ENDED))[KEY_AUTO_ENDED] || {};
  const fresh = (v) => v && typeof v === "object" && Date.now() - v.at < AUTO_ENDED_KEEP_MS;
  const chatrooms = Object.fromEntries(Object.entries(raw.chatrooms || {}).filter(([, v]) => fresh(v)));
  return { chatrooms };
}

export async function setAutoEnded(value) {
  await chrome.storage.local.set({ [KEY_AUTO_ENDED]: value });
}
