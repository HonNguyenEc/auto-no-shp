// Kết thúc live Shopee từ extension (không qua BE, không Open API).
//
// Cách 1 — gọi API của trang: POST live.shopee.vn/webapi/v1/session/<id>/end.
//   API cần header chống bot (x-sap-sec, af-ac-enc-dat, x-livestreaming-auth…) do JS
//   của trang sinh cho từng request, nên phải gọi TRONG tab live (world MAIN), dùng
//   cookie và SDK của chính trang. Gọi từ service worker sẽ bị 403 `90309999`.
// Cách 2 — nếu Shopee từ chối cách 1: bấm nút "Kết thúc" trên trang; trang tự gọi
//   API trên với đủ header.
// Cả hai cách đều được xác nhận bằng webRequest: request /end trả HTTP 200.

import {
  LIVE_END_PATH,
  LIVE_END_URL_PATTERN,
  LIVE_END_WAIT_MS,
  LIVE_TAB_PATTERN,
  SHOPEE_ERR_SESSION_INIT,
} from "../../shared/config.js";
import { releaseLeaveGuard } from "./leave-guard.js";
import { callLivePage, sessionIdOf, shopeeError, shopeeOk, watchRequest } from "./page-api.js";

// ------------------------------------------------------------ chạy trong trang
// Hàm dưới được chèn vào trang (chrome.scripting) nên phải tự chứa mọi thứ.

// Tìm (dryRun) hoặc bấm nút "Kết thúc" + nút xác nhận. Chữ phải khớp nguyên vẹn.
async function pageClickEnd(dryRun) {
  const END_RX = /^(kết thúc|kết thúc (buổi |phiên )?(live|livestream|phát|phát trực tiếp)|end|end (live|livestream|stream|streaming))$/i;
  const CONFIRM_RX = /^(kết thúc|kết thúc (live|livestream)|xác nhận|đồng ý|ok|end|end live|confirm|yes)$/i;
  const MODAL_SELECTOR =
    "[role=dialog],[aria-modal=true],[class*=modal],[class*=Modal],[class*=dialog],[class*=Dialog],[class*=popconfirm],[class*=popover]";

  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && cs.opacity !== "0";
  };
  const enabled = (b) => !b.disabled && b.getAttribute("aria-disabled") !== "true";
  const buttons = (root) =>
    [...root.querySelectorAll("button,[role=button]")].filter((b) => visible(b) && enabled(b));
  const modals = () => [...document.querySelectorAll(MODAL_SELECTOR)].filter(visible);
  const findEnd = () => {
    const open = modals();
    return buttons(document)
      .filter((b) => !open.some((m) => m.contains(b)))
      .find((b) => END_RX.test(norm(b.innerText)));
  };
  const press = (el) => {
    el.scrollIntoView({ block: "center" });
    el.click();
  };

  const btn = findEnd();
  if (!btn) return { found: false };
  const label = norm(btn.innerText);
  if (dryRun) return { found: true, label };

  press(btn);
  let confirm = null;
  for (let i = 0; i < 10 && !confirm; i += 1) {
    await sleep(300);
    confirm =
      modals()
        .flatMap((m) => buttons(m))
        .find((b) => b !== btn && CONFIRM_RX.test(norm(b.innerText))) || null;
  }
  const confirmLabel = confirm ? norm(confirm.innerText) : null;
  if (confirm) press(confirm);
  return { found: true, label, confirmLabel };
}

// ------------------------------------------------------------ service worker

async function findButton(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: pageClickEnd,
      args: [true],
    });
    const hit = results.find((r) => r.result?.found);
    return hit ? { frameId: hit.frameId, label: hit.result.label } : null;
  } catch {
    return null; // tab chưa tải xong hoặc không cho chèn script
  }
}

// Tab trang live Shopee đang mở (ưu tiên tab đang xem), chưa làm gì.
// → { tabId, title, sessionId, frameId, label }
export async function findEndLiveTarget() {
  const tabs = await chrome.tabs.query({ url: LIVE_TAB_PATTERN });
  tabs.sort((a, b) => Number(b.active) - Number(a.active));

  const withSession = tabs.filter((t) => sessionIdOf(t.url));
  for (const tab of withSession.length ? withSession : tabs) {
    const sessionId = sessionIdOf(tab.url);
    const button = await findButton(tab.id);
    if (sessionId || button) {
      return { tabId: tab.id, title: tab.title, sessionId, frameId: button?.frameId ?? 0, label: button?.label || "" };
    }
  }
  throw new Error("Không thấy tab trang live Shopee (live.shopee.vn/pc/live?session=…). Mở trang live rồi thử lại.");
}

// → { ended, notLive?, method: "api" | "button", sessionId, detail }
export async function endLive({ tabId, sessionId, frameId }) {
  let apiDetail = "";
  // Sắp tắt live: thôi tự chọn "Cancel" trên hộp "Leave site?", để trang tự chuyển sang trang kết
  // thúc (và người dùng đóng tab) được, không bị kẹt lại ở trang live.
  await releaseLeaveGuard(tabId).catch((e) => console.warn("[end-live] gỡ leave-guard", e.message));

  if (sessionId) {
    const api = await callLivePage(tabId, LIVE_END_PATH(sessionId), "POST");
    console.log("[end-live] api", { tabId, sessionId, status: api.status, body: api.body });
    if (shopeeOk(api)) return { ended: true, method: "api", sessionId, detail: shopeeError(api) };
    apiDetail = shopeeError(api);
    // Phiên nháp chưa bắt đầu live: không có gì để tắt. Không bấm nút, vì người dùng có thể
    // đang bấm "Bắt đầu" và trang chuyển sang nút "Kết thúc" của chính phiên vừa lên live.
    if (api.body?.err_code === SHOPEE_ERR_SESSION_INIT) {
      return { ended: false, notLive: true, method: "api", sessionId, detail: `phiên chưa bắt đầu live (${apiDetail})` };
    }
  }

  // Cách 2: bấm nút trên trang.
  const watch = watchRequest(tabId, LIVE_END_URL_PATTERN, LIVE_END_WAIT_MS);
  let clicked;
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId ?? 0] },
      func: pageClickEnd,
      args: [false],
    });
    clicked = res?.result;
  } catch (e) {
    clicked = { found: false, error: e.message };
  }
  if (!clicked?.found) {
    throw new Error(
      `Không kết thúc được live.${apiDetail ? ` API bị từ chối (${apiDetail}).` : ""} Không thấy nút "Kết thúc" trên trang.`
    );
  }

  const status = await watch;
  console.log("[end-live] button", { tabId, sessionId, ...clicked, status });
  const buttonDetail = `bấm "${clicked.label}"${clicked.confirmLabel ? ` → "${clicked.confirmLabel}"` : ""}`;
  return {
    ended: status === 200,
    method: "button",
    sessionId,
    detail:
      status === 200
        ? buttonDetail
        : `${buttonDetail}, request /end ${status === null ? "không thấy" : `trả HTTP ${status}`}` +
          (apiDetail ? `; API: ${apiDetail}` : ""),
  };
}
