import { AUTO_ENDED_KEEP_MS, DEFAULT_BACKEND_URL } from "./config.js";

// session: { backendUrl, accessToken, refreshToken, user } — không lưu mật khẩu.
// prefs:   { backendUrl, brandId, autoChatroom, autoPin, autoGoLive } — lựa chọn của người dùng, giữ cả sau khi đăng xuất.
// autoReport: kết quả lần tự lấy ChatroomID gần nhất (hiện ở popup).
const KEY_SESSION = "session";
const KEY_PREFS = "prefs";
const KEY_AUTO_REPORT = "autoReport";
// autoEnded: { chatrooms: { [chatroomId]: { at, ended, attempts } } } — live đã (thử) kết thúc.
const KEY_AUTO_ENDED = "autoEnded";
// liveItems: { [brandId]: { brandId, setId, sessionId, fetchedAt, total, products: [{ itemId, ... }] } }
// — danh sách sản phẩm lấy lần gần nhất từ trang live, theo brand, dùng cho pin. `setId`: bộ sản
// phẩm (active_item_set_id) của brand lúc lấy; bộ đổi thì danh sách bị bỏ (xem live-items.js).
const KEY_LIVE_ITEMS = "liveItems";
// pinReport: lần pin theo BE gần nhất { brandId, itemId, name, ok, detail, at } (hiện ở popup).
const KEY_PIN_REPORT = "pinReport";
// recorder: { enabled } — đang ghi API Shopee; apiLog: các request đã ghi (xem api-recorder.js).
const KEY_RECORDER = "recorder";
const KEY_API_LOG = "apiLog";

// goLive: phiên đã chuẩn bị lên live { brandId, tabId, sessionId, chatroomId, serverUrl, streamKey,
// title, preparedAt, startedAt } (xem go-live.js).
const KEY_GO_LIVE = "goLive";
// goLiveReport: lần tự lên live theo lịch gần nhất { brandId, step, ok, detail, at } (hiện ở popup).
const KEY_GO_LIVE_REPORT = "goLiveReport";

export async function getGoLiveReport() {
  return (await chrome.storage.local.get(KEY_GO_LIVE_REPORT))[KEY_GO_LIVE_REPORT] || null;
}

export async function setGoLiveReport(report) {
  await chrome.storage.local.set({ [KEY_GO_LIVE_REPORT]: { ...report, at: new Date().toISOString() } });
}

export async function getGoLive() {
  return (await chrome.storage.local.get(KEY_GO_LIVE))[KEY_GO_LIVE] || null;
}

export async function setGoLive(value) {
  await chrome.storage.local.set({ [KEY_GO_LIVE]: value });
}

export async function getRecorder() {
  return { enabled: false, ...((await chrome.storage.local.get(KEY_RECORDER))[KEY_RECORDER] || {}) };
}

export async function setRecorder(value) {
  await chrome.storage.local.set({ [KEY_RECORDER]: value });
}

export async function getApiLog() {
  return (await chrome.storage.local.get(KEY_API_LOG))[KEY_API_LOG] || [];
}

export async function setApiLog(entries) {
  await chrome.storage.local.set({ [KEY_API_LOG]: entries });
}

export async function getPinReport() {
  return (await chrome.storage.local.get(KEY_PIN_REPORT))[KEY_PIN_REPORT] || null;
}

export async function setPinReport(report) {
  await chrome.storage.local.set({ [KEY_PIN_REPORT]: { ...report, at: new Date().toISOString() } });
}

async function liveItemsByBrand() {
  const raw = (await chrome.storage.local.get(KEY_LIVE_ITEMS))[KEY_LIVE_ITEMS];
  // Bản cũ lưu một danh sách chung (có `products` ở ngoài cùng): bỏ.
  return raw && typeof raw === "object" && !Array.isArray(raw.products) ? raw : {};
}

export async function getLiveItems(brandId) {
  return (await liveItemsByBrand())[brandId] || null;
}

// value null: xoá danh sách của brand.
export async function setLiveItems(brandId, value) {
  const all = await liveItemsByBrand();
  if (value) all[brandId] = value;
  else delete all[brandId];
  await chrome.storage.local.set({ [KEY_LIVE_ITEMS]: all });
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
  return { backendUrl: DEFAULT_BACKEND_URL, brandId: "", autoChatroom: true, autoPin: true, autoGoLive: true, ...prefs };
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
