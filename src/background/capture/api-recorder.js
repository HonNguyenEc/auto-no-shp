// Ghi lại API mà các trang Shopee tự gọi, để dò luồng lên live (tạo phiên, gắn giỏ hàng,
// lấy URL/key đẩy luồng) trước khi viết code gọi lại các API đó.
//
// Dùng chrome.debugger (Network domain), không chèn JS vào trang: SDK chống bot của Shopee
// không thấy gì khác thường. Gắn vào mọi tab *.shopee.vn khi đang ghi, kể cả tab mới mở
// (nút "Bắt đầu Livestream" ở banhang mở trang thiết lập ở tab mới — DevTools của tab cũ
// không thấy request của tab đó). Chrome hiện thanh "đang gỡ lỗi trình duyệt" khi đang ghi.

import {
  RECORD_BODY_MAX_CHARS,
  RECORD_EXCLUDE_RX,
  RECORD_MAX_ENTRIES,
  RECORD_URL_RX,
  SHOPEE_PAGE_RX,
} from "../../shared/config.js";
import { getApiLog, getRecorder, setApiLog, setRecorder } from "../../shared/storage.js";
import { captureInitiator, redactLog } from "./recorder-diagnostics.js";

const PROTOCOL = "1.3";
const attached = new Set(); // tabId
const pending = new Map(); // `${tabId}:${requestId}` → entry đang chờ response
let log = null; // mảng entry, nạp từ storage lần đầu
let saveTimer = null;

async function loadLog() {
  log ??= await getApiLog();
  return log;
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => setApiLog(log), 500);
}

async function push(entry) {
  await loadLog();
  log.push(entry);
  if (log.length > RECORD_MAX_ENTRIES) log.splice(0, log.length - RECORD_MAX_ENTRIES);
  scheduleSave();
}

// Body dạng JSON nếu đọc được trọn vẹn; quá dài thì giữ chuỗi bị cắt.
function decodeBody(text) {
  if (text === undefined || text === null || text === "") return text ?? null;
  if (text.length > RECORD_BODY_MAX_CHARS) return `${text.slice(0, RECORD_BODY_MAX_CHARS)}…[cắt, dài ${text.length}]`;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// Bỏ cookie: log có thể được gửi đi để phân tích.
function cleanHeaders(headers = {}) {
  return Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== "cookie"));
}

const wanted = (url) => RECORD_URL_RX.test(url) && !RECORD_EXCLUDE_RX.test(url);

async function send(tabId, method, params = {}) {
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

async function onEvent({ tabId }, method, params) {
  if (!attached.has(tabId)) return;
  const key = `${tabId}:${params.requestId}`;

  if (method === "Network.requestWillBeSent") {
    const { request, type, documentURL } = params;
    // Điều hướng trang: chỉ ghi URL, để biết nút trên trang mở trang nào.
    if (type === "Document" && SHOPEE_PAGE_RX.test(request.url)) {
      await push({ at: new Date().toISOString(), tabId, kind: "page", method: request.method, url: request.url });
      return;
    }
    if ((type !== "XHR" && type !== "Fetch") || !wanted(request.url)) return;
    pending.set(key, {
      at: new Date().toISOString(),
      tabId,
      kind: "api",
      page: documentURL,
      initiator: captureInitiator(params.initiator),
      method: request.method,
      url: request.url,
      requestHeaders: cleanHeaders(request.headers),
      requestBody: decodeBody(request.postData),
      hasPostData: Boolean(request.hasPostData),
    });
    return;
  }

  const entry = pending.get(key);
  if (!entry) return;

  if (method === "Network.responseReceived") {
    entry.status = params.response.status;
    entry.mimeType = params.response.mimeType;
    return;
  }

  if (method === "Network.loadingFailed") {
    pending.delete(key);
    await push({ ...entry, error: params.errorText || "failed" });
    return;
  }

  if (method === "Network.loadingFinished") {
    pending.delete(key);
    // postData lớn không đi kèm sự kiện: hỏi lại.
    if (entry.hasPostData && entry.requestBody === null) {
      try {
        entry.requestBody = decodeBody((await send(tabId, "Network.getRequestPostData", { requestId: params.requestId })).postData);
      } catch {
        /* request đã bị trình duyệt giải phóng */
      }
    }
    try {
      const res = await send(tabId, "Network.getResponseBody", { requestId: params.requestId });
      entry.responseBody = res.base64Encoded ? "[nhị phân]" : decodeBody(res.body);
    } catch (e) {
      entry.responseBody = `[không đọc được: ${e.message}]`;
    }
    delete entry.hasPostData;
    await push(entry);
    console.log("[api-rec]", entry.method, entry.status, entry.url);
  }
}

async function attach(tabId) {
  if (attached.has(tabId)) return;
  attached.add(tabId);
  try {
    await chrome.debugger.attach({ tabId }, PROTOCOL);
  } catch (e) {
    // Service worker khởi động lại khi debugger của chính extension vẫn còn gắn: dùng tiếp.
    if (!/already attached/i.test(e.message)) {
      attached.delete(tabId);
      console.warn("[api-rec] không gắn được tab", tabId, e.message);
      return;
    }
  }
  try {
    await send(tabId, "Network.enable", { maxPostDataSize: 65536 });
  } catch (e) {
    attached.delete(tabId);
    await chrome.debugger.detach({ tabId }).catch(() => {});
    console.warn("[api-rec] Network.enable lỗi", tabId, e.message);
    return;
  }
  // Call stack của Network.Initiator cần Debugger domain. Không đặt breakpoint,
  // không dừng trang; nếu không hỗ trợ thì vẫn ghi request/response bình thường.
  try {
    await send(tabId, "Debugger.enable");
    await send(tabId, "Debugger.setSkipAllPauses", { skip: true });
    await send(tabId, "Debugger.setAsyncCallStackDepth", { maxDepth: 8 });
  } catch (e) {
    console.warn("[api-rec] không bật được call stack", tabId, e.message);
  }
}

async function detachAll() {
  const tabs = [...attached];
  attached.clear();
  pending.clear();
  await Promise.all(tabs.map((tabId) => chrome.debugger.detach({ tabId }).catch(() => {})));
}

async function attachShopeeTabs() {
  const tabs = await chrome.tabs.query({ url: "*://*.shopee.vn/*" });
  await Promise.all(tabs.map((t) => attach(t.id)));
}

// → { enabled, count, tabs }
export async function getRecorderState() {
  const { enabled } = await getRecorder();
  return { enabled, count: (await loadLog()).length, tabs: attached.size };
}

export async function setRecording(enabled) {
  await setRecorder({ enabled: Boolean(enabled) });
  if (enabled) await attachShopeeTabs();
  else await detachAll();
  return getRecorderState();
}

export async function getRecordedLog() {
  return redactLog(await loadLog());
}

export async function clearRecordedLog() {
  log = [];
  pending.clear();
  await setApiLog(log);
  return getRecorderState();
}

export function registerApiRecorder() {
  chrome.debugger.onEvent.addListener((source, method, params) => {
    onEvent(source, method, params).catch((e) => console.warn("[api-rec]", method, e.message));
  });
  // Người dùng bấm "Huỷ" trên thanh gỡ lỗi, hoặc tab đóng.
  chrome.debugger.onDetach.addListener(({ tabId }, reason) => {
    attached.delete(tabId);
    if (reason === "canceled_by_user") setRecorder({ enabled: false });
  });
  // Tab mới / tab chuyển sang trang Shopee: gắn ngay khi biết URL, trước khi JS của trang gọi API.
  chrome.tabs.onUpdated.addListener(async (tabId, info) => {
    if (!info.url || !SHOPEE_PAGE_RX.test(info.url) || attached.has(tabId)) return;
    if ((await getRecorder()).enabled) await attach(tabId);
  });
  chrome.tabs.onRemoved.addListener((tabId) => attached.delete(tabId));
  // Service worker vừa khởi động lại khi đang ghi: gắn lại.
  getRecorder().then(({ enabled }) => enabled && attachShopeeTabs());
}
