// Gọi webapi của live.shopee.vn NGAY TRONG tab trang live.
//
// Các API live.shopee.vn/webapi/v1/session/* cần header chống bot (x-sap-sec, af-ac-enc-dat,
// x-livestreaming-auth…) do JS của trang sinh cho từng request. Gọi từ service worker hay BE
// bị 403 `90309999`; gọi trong trang (world MAIN) thì dùng cookie và SDK của chính trang.

import { LIVE_TAB_PATTERN } from "../../shared/config.js";

// Chạy trong trang (chrome.scripting) nên phải tự chứa mọi thứ.
async function pageFetch(path, method, jsonBody) {
  const cookie = (name) => {
    const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
    return m ? decodeURIComponent(m[1]) : "";
  };
  const deviceId = cookie("LIVE_STREAMING_UUID_KEY") || cookie("SPC_F");
  const headers = {
    accept: "application/json, text/plain, */*",
    "client-info": `platform=9;device_id=${deviceId};language=vi`,
  };
  if (jsonBody !== null) headers["content-type"] = "application/json";
  try {
    const res = await fetch(path, {
      method,
      credentials: "include",
      headers,
      body: jsonBody === null ? undefined : jsonBody,
    });
    const text = await res.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = text.slice(0, 300);
    }
    return { status: res.status, body };
  } catch (e) {
    return { status: 0, body: String(e) };
  }
}

// `body`: object gửi dạng JSON (hoặc bỏ trống). → { status, body }
export async function callLivePage(tabId, path, method = "GET", body = undefined) {
  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    func: pageFetch,
    args: [path, method, body === undefined ? null : JSON.stringify(body)],
  });
  return res?.result || { status: 0, body: "Không chạy được trong trang" };
}

// Shopee webapi trả { err_code, err_msg, data } (có nơi dùng `code`/`msg`).
export function shopeeOk({ status, body }) {
  if (status !== 200) return false;
  if (!body || typeof body !== "object") return true;
  const code = body.err_code ?? body.code ?? body.error ?? 0;
  return code === 0;
}

export function shopeeError({ status, body }) {
  if (body && typeof body === "object") {
    const code = body.err_code ?? body.code ?? body.error;
    const msg = body.err_msg ?? body.msg ?? body.message ?? "";
    return `HTTP ${status}${code !== undefined ? `, code ${code}` : ""}${msg ? `: ${msg}` : ""}`;
  }
  return `HTTP ${status}${body ? `: ${body}` : ""}`;
}

export function sessionIdOf(url) {
  try {
    return new URL(url).searchParams.get("session") || "";
  } catch {
    return "";
  }
}

// Tab trang live có ?session=<id>, ưu tiên tab đang xem. → { tabId, title, sessionId }
export async function findLiveTab() {
  const tabs = await chrome.tabs.query({ url: LIVE_TAB_PATTERN });
  tabs.sort((a, b) => Number(b.active) - Number(a.active));
  const tab = tabs.find((t) => sessionIdOf(t.url));
  if (!tab) {
    throw new Error("Không thấy tab trang live Shopee (live.shopee.vn/pc/live?session=…). Mở trang live rồi thử lại.");
  }
  return { tabId: tab.id, title: tab.title, sessionId: sessionIdOf(tab.url) };
}
