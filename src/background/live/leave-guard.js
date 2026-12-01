// Trang live (live.shopee.vn/pc/live?session=…) đặt beforeunload, nên khi tab bị điều hướng/tải lại
// Chrome hiện hộp "Leave site? — Leave / Cancel". Rời trang giữa lúc live là mất phiên, nên khi hộp
// này hiện trên trang live, tự chọn "Cancel" (ở lại).
//
// Hộp là dialog gốc của trình duyệt: script trong trang không bấm được, và trang bị treo khi hộp
// đang mở. Chỉ CDP trả lời được: gắn chrome.debugger vào tab live, nghe Page.javascriptDialogOpening
// và gọi Page.handleJavaScriptDialog { accept: false }. Chrome hiện thanh "đang gỡ lỗi trình duyệt"
// trong lúc gắn. Live kết thúc hoặc tab rời trang live thì gỡ, để người dùng đóng tab bình thường.

import { acquireDebugger, releaseDebugger, sendDebugger } from "../capture/debugger-session.js";
import { liveUrl } from "./live-location.js";

const OWNER = "leave-guard";
const guarded = new Map(); // tabId → URL live đang giữ
const declined = new Map(); // tabId → URL live người dùng đã bấm "Huỷ" gỡ lỗi: không gắn lại

async function guard(tabId, url) {
  if (guarded.get(tabId) === url || declined.get(tabId) === url) return;
  guarded.set(tabId, url);
  if (!(await acquireDebugger(tabId, OWNER))) {
    guarded.delete(tabId);
    return;
  }
  try {
    await sendDebugger(tabId, "Page.enable");
    console.log("[leave-guard] đang giữ tab live", { tabId, url });
  } catch (e) {
    console.warn("[leave-guard] Page.enable lỗi", tabId, e.message);
    await unguard(tabId);
  }
}

async function unguard(tabId) {
  if (!guarded.delete(tabId)) return;
  await releaseDebugger(tabId, OWNER);
}

// Live đã kết thúc trên tab này: thôi giữ, để người dùng rời/đóng tab được.
export async function releaseLeaveGuard(tabId) {
  const url = guarded.get(tabId);
  await unguard(tabId);
  if (url) declined.set(tabId, url);
}

async function syncTab(tabId, tabUrl) {
  const url = liveUrl(tabUrl);
  if (url) await guard(tabId, url);
  else {
    declined.delete(tabId);
    await unguard(tabId);
  }
}

async function onDialog(tabId, params) {
  if (params.type !== "beforeunload" || !guarded.has(tabId)) return;
  await sendDebugger(tabId, "Page.handleJavaScriptDialog", { accept: false });
  console.log("[leave-guard] đã chọn Cancel trên hộp Leave site?", { tabId, url: params.url });
}

export function registerLeaveGuard() {
  chrome.debugger.onEvent.addListener(({ tabId }, method, params) => {
    if (method !== "Page.javascriptDialogOpening") return;
    onDialog(tabId, params).catch((e) => console.warn("[leave-guard] không bấm được Cancel", tabId, e.message));
  });
  chrome.debugger.onDetach.addListener(({ tabId }, reason) => {
    const url = guarded.get(tabId);
    guarded.delete(tabId);
    if (url && reason === "canceled_by_user") declined.set(tabId, url);
  });
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.url || info.status === "complete") void syncTab(tabId, tab.url).catch(console.warn);
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    guarded.delete(tabId);
    declined.delete(tabId);
  });
  // Service worker vừa khởi động lại: giữ lại các tab đang ở trang live.
  chrome.tabs
    .query({ url: "https://live.shopee.vn/pc/live*" })
    .then((tabs) => Promise.all(tabs.map((t) => syncTab(t.id, t.url))))
    .catch(console.warn);
}
