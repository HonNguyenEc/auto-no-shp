// Tự lên live Shopee: gọi API của trang live.shopee.vn ngay trong tab đó, như trang tự làm
// (API cần header chống bot do SDK của trang gắn, xem page-api.js). Không bấm gì trên trang.
//
// Shopee không có bước "tạo phiên": mỗi tài khoản luôn có một phiên nháp (status 0),
// GET /webapi/v1/session trả về phiên đó. Hai bước:
//   1. prepareLive: ghi tiêu đề/mô tả/ảnh bìa/is_test của BE vào phiên nháp, gắn bộ sản phẩm,
//      lấy URL/key đẩy luồng rồi gửi về BE (stream-config) cho app OBS.
//   2. startLive: khi OBS đã đẩy luồng, bấm "Bắt đầu" trên trang xem trước.
//
// Request của chính trang có chữ ký X-Livestreaming-Auth do client riêng của app live gắn; fetch
// của extension không có. Shopee chặn request thiếu chữ ký ở các API nhạy cảm: PUT …/items
// (7913016), preview (7940003 "phần mềm hỗ trợ livestream không hợp lệ"). Extension không tự tạo
// chữ ký và không giả lập các bước kiểm tra bot: các bước đó để TRANG tự làm — mở trang xem
// trước để trang tự lấy URL/key rồi đọc trên trang, bấm nút "Bắt đầu" để trang tự gọi /live.

import {
  CHATROOM_WAIT_MS,
  GO_LIVE_ERR_CONFIG_MISSING,
  GO_LIVE_ERR_ITEM_SET_NOT_FOUND,
  GO_LIVE_ERR_LIVE_ELSEWHERE,
  GO_LIVE_ERR_NO_STREAM,
  GO_LIVE_ERR_SELLER_TAB_MISSING,
  GO_LIVE_ERR_SESSION_STALE,
  LIVE_ELSEWHERE_NOTICE_RX,
  LIVE_CART_PATH,
  LIVE_ITEMS_MAX_PAGES,
  LIVE_ITEMS_PAGE_SIZE,
  LIVE_ORIGIN,
  LIVE_PAGE_URL,
  LIVE_PRODUCT_SET_ATTACH_PATH,
  LIVE_PRODUCT_SET_PAGE_SIZE,
  LIVE_PRODUCT_SET_PATH,
  LIVE_SESSION_PATH,
  LIVE_SESSION_UPDATE_PATH,
  LIVE_PREVIEW_PAGE_URL,
  LIVE_START_URL_PATTERN,
  LIVE_ON_AIR_CONFIRM_MS,
  LIVE_ON_AIR_POLL_MS,
  LIVE_START_BUTTON_WAIT_MS,
  LIVE_START_WAIT_MS,
  LIVE_STATUS_DRAFT,
  LIVE_STATUS_LIVE,
  LIVE_SETUP_LOAD_TIMEOUT_MS,
  LIVE_SETUP_SETTLE_MS,
  LIVE_SETUP_URL,
  LIVE_TAB_PATTERN,
  SELLER_CENTER_TAB_PATTERN,
  SELLER_LIVE_LIST_URL,
  TIMEZONE,
} from "../../shared/config.js";
import { getGoLive, setGoLive } from "../../shared/storage.js";
import { forgetTabChatroom, getChatroomId } from "../capture/chatroom.js";
import { getPageDeviceId } from "../capture/client-info.js";
import { getLiveConfig, saveStreamConfig } from "../api/go-live-api.js";
import { pinFirstOnce } from "./first-pin.js";
import { syncLiveItemsSet } from "./live-items.js";
import { armLiveRecovery, recoverLiveLocation } from "./live-location.js";
import { callLivePage, shopeeError, shopeeOk, watchRequest } from "./page-api.js";

// Gọi API trong trang; lỗi thì ném kèm việc đang làm (e.res: { status, body }). → body.data
async function pageApi(tabId, what, path, method = "GET", body = undefined) {
  const res = await callLivePage(tabId, path, method, body);
  if (!shopeeOk(res)) {
    const page = await chrome.tabs.get(tabId).then((t) => t.url, () => "");
    console.warn("[go-live]", what, { page, method, path, sent: body, status: res.status, body: res.body });
    throw Object.assign(new Error(`Shopee từ chối ${what} (${shopeeError(res)})`), { res });
  }
  console.log("[go-live]", what, path, res.status);
  return res.body?.data ?? null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Lỗi kèm mã để BE xử lý đúng (config.js: GO_LIVE_ERR_*); không mã thì BE dùng mã chung của bước.
const codedError = (code, message) => Object.assign(new Error(message), { code });

const activeFirst = (tabs) => tabs.sort((a, b) => Number(b.active) - Number(a.active));

// Chờ tab tải xong (status complete), quá hạn thì báo lỗi. → tab
function waitTabComplete(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    const done = (fn, value) => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      fn(value);
    };
    const onUpdated = (id, info, tab) => {
      if (id === tabId && info.status === "complete") done(resolve, tab);
    };
    const timer = setTimeout(() => done(reject, new Error("Trang thiết lập live tải quá lâu")), timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.get(tabId).then((tab) => tab.status === "complete" && done(resolve, tab), () => {});
  });
}

// Chỉ các trang /pc/… của live.shopee.vn có JS của app live: nó gắn X-Livestreaming-Auth,
// af-ac-enc-dat (chữ ký từng request) vào fetch của trang. Gọi từ trang gốc live.shopee.vn/
// thiếu các header đó: host/items bị 403 `90309999`.
function isLiveAppUrl(url) {
  try {
    const u = new URL(url);
    return u.origin === LIVE_ORIGIN && u.pathname.startsWith("/pc/");
  } catch {
    return false;
  }
}

// Như BE (_resolve_title): {{now.date()}} → ngày giờ VN dạng dd.MM.
function resolveTitle(template) {
  const parts = new Intl.DateTimeFormat("vi-VN", { timeZone: TIMEZONE, day: "2-digit", month: "2-digit" }).formatToParts(
    new Date()
  );
  const part = (type) => parts.find((p) => p.type === type)?.value;
  const [day, month] = [part("day"), part("month")];
  return String(template || "").trim().replace(/\{\{now\.date\(\)\}\}/g, `${day}.${month}`);
}

// Tab live.shopee.vn để gọi API (cần JS của trang để có header chống bot). Chưa có thì mở trang
// thiết lập live từ tab Kênh người bán, như nút "Bắt đầu Livestream" (mở ở nền, không chiếm tab đang xem).
async function findLiveOriginTab() {
  const liveTabs = activeFirst((await chrome.tabs.query({ url: LIVE_TAB_PATTERN })).filter((t) => isLiveAppUrl(t.url)));
  if (liveTabs.length) return liveTabs[0].id;

  const [seller] = activeFirst(await chrome.tabs.query({ url: SELLER_CENTER_TAB_PATTERN }));
  if (!seller) {
    throw codedError(
      GO_LIVE_ERR_SELLER_TAB_MISSING,
      `Không thấy tab Kênh người bán. Mở ${SELLER_LIVE_LIST_URL} (đã đăng nhập shop) rồi thử lại.`
    );
  }
  const created = await chrome.tabs.create({
    url: LIVE_SETUP_URL,
    active: false,
    windowId: seller.windowId,
    index: seller.index + 1,
    openerTabId: seller.id,
  });
  const tab = await waitTabComplete(created.id, LIVE_SETUP_LOAD_TIMEOUT_MS);
  if (!isLiveAppUrl(tab.url)) {
    throw codedError(GO_LIVE_ERR_SELLER_TAB_MISSING, `Trang thiết lập live bị chuyển sang ${tab.url}: shop chưa đăng nhập Shopee Live?`);
  }
  await sleep(LIVE_SETUP_SETTLE_MS); // để SDK chống bot của trang khởi tạo xong
  console.log("[go-live] mở trang thiết lập", { tabId: tab.id, from: seller.url });
  return tab.id;
}

// Ảnh bìa của phiên là mã ảnh Shopee (vd. vn-11134104-81ztc-mu377trehbt250). BE lưu URL:
// chỉ dùng được khi URL là ảnh Shopee (…/file/<mã>); ảnh nơi khác cần API tải ảnh lên (chưa có).
function shopeeImageId(url) {
  const last = String(url || "").split(/[?#]/)[0].split("/").pop() || "";
  const id = last.replace(/(_tn)?(@.*)?(\.\w+)?$/, "");
  return /^[a-z]{2}-\d{8}-[a-z0-9-]+$/i.test(id) ? id : "";
}

async function listProductSets(tabId, sessionId) {
  const sets = [];
  for (let offset = 0; offset < 200; offset += LIVE_PRODUCT_SET_PAGE_SIZE) {
    const data = await pageApi(tabId, "lấy bộ sản phẩm", LIVE_PRODUCT_SET_PATH(sessionId, offset, LIVE_PRODUCT_SET_PAGE_SIZE));
    const page = Array.isArray(data?.set) ? data.set : [];
    sets.push(...page);
    if (!data?.has_more || !page.length) break;
  }
  return sets;
}

// Toàn bộ giỏ (kể cả sản phẩm ẩn), như trang gọi. → [{ shop_id, item_id }]
async function listCart(tab) {
  const items = [];
  for (let page = 0; page < LIVE_ITEMS_MAX_PAGES; page += 1) {
    const data = await pageApi(tab.tabId, "lấy giỏ hàng", LIVE_CART_PATH(tab.sessionId, page * LIVE_ITEMS_PAGE_SIZE, LIVE_ITEMS_PAGE_SIZE));
    const list = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
    items.push(...list);
    if (list.length < LIVE_ITEMS_PAGE_SIZE) break;
  }
  return items
    .map((i) => ({ shop_id: Number(i.shop_id ?? i.shopid), item_id: Number(i.item_id ?? i.itemid) }))
    .filter((i) => i.shop_id && i.item_id);
}

// Gắn bộ sản phẩm vào giỏ. Attach lưu giỏ luôn ở Shopee; trang còn gọi PUT …/items khi bấm
// "Tiếp theo" nhưng API đó cần chữ ký của app, và giỏ đã đủ mà không cần nó. → { setName, failed, count }
async function applyProductSet(tab, setId) {
  const sets = await listProductSets(tab.tabId, tab.sessionId);
  const set = sets.find((s) => String(s.set_id) === setId);
  if (!set) {
    const names = sets.map((s) => `${s.name} (${s.set_id})`).join(", ") || "không có";
    throw codedError(GO_LIVE_ERR_ITEM_SET_NOT_FOUND, `Bộ sản phẩm ${setId} của BE không có trong shop. Các bộ hiện có: ${names}`);
  }
  const attached = await pageApi(tab.tabId, "gắn bộ sản phẩm", LIVE_PRODUCT_SET_ATTACH_PATH(tab.sessionId), "POST", {
    set_id: [set.set_id],
  });

  const items = await listCart(tab);
  if (!items.length) throw new Error("Giỏ hàng trống sau khi gắn bộ sản phẩm");
  return { setName: set.name, failed: Number(attached?.failed_item_count) || 0, count: items.length };
}

// Chuyển tab sang `url` (nếu chưa ở đó) và chờ trang tải xong.
async function openPage(tabId, url) {
  const tab = await chrome.tabs.get(tabId);
  if (tab.url?.startsWith(url)) return;
  await chrome.tabs.update(tabId, { url });
  await sleep(500); // để status chuyển sang loading trước khi chờ complete
  await waitTabComplete(tabId, LIVE_SETUP_LOAD_TIMEOUT_MS);
  await sleep(LIVE_SETUP_SETTLE_MS);
}

// Chạy trong trang (world MAIN, chrome.scripting) nên phải tự chứa mọi thứ. Lấy URL và Key đẩy
// luồng của trang xem trước bằng cách bấm hai nút "Copy" cạnh ô URL và ô Key: trong lúc bấm, tạm
// bắt chữ trang đưa vào clipboard (navigator.clipboard.writeText / document.execCommand("copy")),
// bấm xong trả lại như cũ. Không bắt được thì đọc chữ hiện trên trang.
// → { values: [chữ bắt được, theo thứ tự nút], texts: [chữ trên trang có rtmp/vn-live] } | null
async function pageCopyPush(waitMs) {
  const COPY_RX = /^(copy|sao chép|sao chep|chép)$/i;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width && r.height && getComputedStyle(el).visibility !== "hidden";
  };
  const copyButtons = () =>
    [...document.querySelectorAll("button,[role=button],span,div,a")].filter(
      (el) => COPY_RX.test(norm(el.innerText)) && visible(el) && ![...el.children].some((c) => COPY_RX.test(norm(c.innerText)))
    );
  // Chữ trên trang trông như URL/key (dự phòng khi không bắt được clipboard).
  const pageTexts = () => {
    const out = [];
    for (const el of document.querySelectorAll("input,textarea")) out.push(String(el.value || "").trim());
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(norm(n.nodeValue));
    return out.filter((t) => /^rtmps?:\/\//i.test(t) || /-live-[\w-]+\?.*secret=/i.test(t));
  };

  // Thông tin để chẩn đoán khi không lấy được: trang nào, tab có bị ẩn không, có những nút gì.
  const debug = () => ({
    url: location.href,
    hidden: document.hidden,
    buttons: [...document.querySelectorAll("button,[role=button]")]
      .filter(visible)
      .map((b) => norm(b.innerText))
      .filter(Boolean)
      .slice(0, 15),
    hasRtmp: /rtmps?:\/\//i.test(document.body?.innerText || ""),
  });

  // Chờ trang vẽ xong hai nút Copy (preview tải xong). Tính theo giờ thật: tab ẩn bị Chrome làm
  // chậm hẹn giờ nên đếm số vòng sẽ sai.
  let buttons = [];
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline && buttons.length < 2) {
    buttons = copyButtons();
    if (buttons.length < 2) await sleep(300);
  }
  if (!buttons.length) return { values: [], texts: pageTexts(), debug: debug() };

  const values = [];
  for (const btn of buttons.slice(0, 2)) {
    let captured = "";
    const clip = navigator.clipboard;
    const hadOwn = clip && Object.prototype.hasOwnProperty.call(clip, "writeText");
    const origExec = document.execCommand;
    const selectionText = () => {
      const a = document.activeElement;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA") && a.selectionEnd > a.selectionStart) {
        return a.value.slice(a.selectionStart, a.selectionEnd);
      }
      return String(document.getSelection?.() || "");
    };
    const onCopy = () => {
      captured = captured || selectionText();
    };
    try {
      if (clip?.writeText) {
        const orig = clip.writeText;
        clip.writeText = function (text) {
          captured = String(text ?? "");
          return orig.call(this, text);
        };
      }
      document.execCommand = function (cmd, ...rest) {
        if (String(cmd).toLowerCase() === "copy") captured = captured || selectionText();
        return origExec.call(this, cmd, ...rest);
      };
      document.addEventListener("copy", onCopy, true);
      btn.click();
      for (let i = 0; i < 10 && !captured; i += 1) await sleep(100);
    } finally {
      document.removeEventListener("copy", onCopy, true);
      document.execCommand = origExec;
      if (clip && !hadOwn) delete clip.writeText;
    }
    values.push(captured.trim());
  }
  return { values, texts: pageTexts(), debug: debug() };
}

// "rtmp://…/live/" + "vn-live-…?txSecret=…", hoặc một chuỗi chứa cả hai. → { serverUrl, streamKey } | null
function pickPush(candidates) {
  const list = candidates.map((v) => String(v || "").trim()).filter(Boolean);
  const full = list.find((v) => /^rtmps?:\/\/.+\?.*secret=/i.test(v));
  if (full) return splitPushUrl(full);
  const server = list.find((v) => /^rtmps?:\/\//i.test(v));
  const key = list.find((v) => !/^rtmps?:\/\//i.test(v) && /-live-[\w-]+\?.*secret=/i.test(v));
  return server && key ? { serverUrl: server, streamKey: key } : null;
}

// URL/key đẩy luồng: mở trang xem trước của phiên (trang tự gọi preview với đủ chữ ký), bấm hai nút
// Copy và lấy chữ trang chép ra. → { serverUrl, streamKey }
async function readPushFromPage(tabId, sessionId) {
  await openPage(tabId, LIVE_PREVIEW_PAGE_URL(sessionId));
  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    func: pageCopyPush,
    args: [15000],
  });
  const found = res?.result;
  if (!found) throw new Error("Không chạy được script trên trang xem trước (tab đã đóng hoặc đang tải).");
  const push = pickPush(found.values) || pickPush(found.texts);
  const d = found.debug || {};
  console.log("[go-live] URL/key từ trang xem trước", {
    sessionId,
    copied: found.values.map((v) => v.slice(0, 40)),
    texts: found.texts.map((v) => v.slice(0, 40)),
    serverUrl: push?.serverUrl,
    ...d,
  });
  if (!push) {
    const where = `trang ${d.url}${d.hidden ? " (tab đang ẩn)" : ""}; nút trên trang: ${d.buttons?.join(", ") || "không có"}`;
    const why = found.values.length
      ? `bấm Copy chép ra "${found.values.map((v) => v.slice(0, 30)).join('", "')}"`
      : 'không thấy nút "Copy"';
    throw new Error(`Không lấy được URL/Key đẩy luồng: ${why}${d.hasRtmp ? "" : ", trang không có chữ rtmp://"}. ${where}`);
  }
  return push;
}

// "rtmp://push-tx.lvb.shopee.vn/live/vn-live-…?txSecret=…" → server "rtmp://…/live/", key "vn-live-…?txSecret=…"
function splitPushUrl(pushUrl) {
  const cut = pushUrl.split("?")[0].lastIndexOf("/") + 1;
  return { serverUrl: pushUrl.slice(0, cut), streamKey: pushUrl.slice(cut) };
}

// Ghi tiêu đề/ảnh bìa/mô tả/is_test vào phiên nháp. Không chặn việc lên live: đã khớp thì không ghi
// lại, Shopee từ chối (vd. code 1000000 với phiên đã được ghi và mở trang xem trước) thì giữ thông
// tin đang có của phiên và ghi chú lại. URL/key và bộ sản phẩm mới là thứ bắt buộc.
// → { title (tiêu đề thật của phiên), note }
async function updateSessionInfo(tabId, draft, { title, cover, description, isTest }) {
  const same =
    draft.title === title &&
    draft.cover_pic === cover &&
    String(draft.description || "").trim() === description &&
    Boolean(draft.is_test) === isTest;
  if (same) return { title, note: "đã đúng, không ghi lại" };
  try {
    await pageApi(tabId, "cập nhật thông tin phiên", LIVE_SESSION_UPDATE_PATH(draft.session_id), "PUT", {
      session: draft.session_id,
      title,
      cover_pic: cover,
      description,
      product_type: draft.product_type ?? 1,
      // Thiết bị của chính trang (sẽ bấm "Bắt đầu"), không phải thiết bị đã tạo phiên nháp.
      device_id: (await getPageDeviceId()) || draft.device_id,
      subtitle: draft.subtitle || "",
      is_test: isTest,
      is_buy_box: Boolean(draft.is_buy_box),
    });
    return { title, note: "đã cập nhật" };
  } catch (e) {
    console.warn("[go-live] giữ thông tin hiện có của phiên", { sessionId: draft.session_id, error: e.message });
    return { title: draft.title || title, note: `giữ thông tin hiện có (${e.message})` };
  }
}

// requireStreamConfig (tự lên live theo lịch): gửi URL/key về BE hỏng thì báo lỗi thay vì chỉ ghi chú.
// → { sessionId, chatroomId, title, cover, products, serverUrl, streamKey, beStreamConfig }
export async function prepareLive(brandId, { requireStreamConfig = false } = {}) {
  if (!brandId) throw new Error("Chưa chọn brand");
  const tabId = await findLiveOriginTab();
  const config = await getLiveConfig(brandId);

  const draft = (await pageApi(tabId, "lấy phiên nháp", LIVE_SESSION_PATH))?.session;
  if (!draft?.session_id) throw new Error("Shopee không trả phiên nháp nào");
  if (draft.status !== LIVE_STATUS_DRAFT) {
    throw codedError(
      GO_LIVE_ERR_LIVE_ELSEWHERE,
      `Phiên ${draft.session_id} đang ở trạng thái ${draft.status}, không phải phiên nháp (đang live?)`
    );
  }
  // Phiên extension đã bấm "Bắt đầu" còn đang phát: chuẩn bị phiên mới là gửi key mới cho OBS,
  // cắt sóng live đó (vd. BE quay lại bước chuẩn bị trong khi live thật ra đã lên).
  const previous = await getGoLive();
  if (previous?.sessionId && (previous.startedAt || previous.liveAcceptedAt)) {
    if ((await liveState(tabId, previous.sessionId)) === "live") {
      throw codedError(GO_LIVE_ERR_LIVE_ELSEWHERE, `Phiên ${previous.sessionId} vẫn đang live, không chuẩn bị phiên mới.`);
    }
  }
  const sessionId = String(draft.session_id);
  const tab = { tabId, sessionId };

  // Thiếu thì giữ giá trị đang có của phiên nháp.
  const title = resolveTitle(config.live_title) || draft.title;
  if (!title) throw codedError(GO_LIVE_ERR_CONFIG_MISSING, "BE chưa có tiêu đề live (live_title) và phiên nháp cũng chưa có");
  const coverId = shopeeImageId(config.live_cover_image_url);
  const cover = coverId || draft.cover_pic;
  if (!cover) {
    throw codedError(
      GO_LIVE_ERR_CONFIG_MISSING,
      "Chưa có ảnh bìa: BE không có ảnh Shopee (live_cover_image_url) và phiên nháp cũng chưa có"
    );
  }
  const sessionInfo = await updateSessionInfo(tabId, draft, {
    title,
    cover,
    // BE để trống thì giữ mô tả của phiên nháp (chuỗi rỗng không phải "không có").
    description: String(config.live_description || draft.description || "").trim(),
    isTest: Boolean(config.live_is_test),
  });

  const setId = String(config.active_item_set_id || "").trim();
  // Bộ sản phẩm của brand đổi thì danh sách sản phẩm đã lưu (dùng cho pin) không còn dùng được.
  await syncLiveItemsSet(brandId, setId);
  const products = setId ? await applyProductSet(tab, setId) : null;

  const { serverUrl, streamKey } = await readPushFromPage(tabId, sessionId);

  let beStreamConfig = "đã gửi";
  try {
    await saveStreamConfig(brandId, serverUrl, streamKey);
  } catch (e) {
    // Tự lên live theo lịch: app OBS lấy key từ BE, gửi hỏng thì bước này hỏng.
    if (e.status === 401 || requireStreamConfig) throw e;
    beStreamConfig = `chưa gửi được: ${e.status === 403 ? "tài khoản thiếu quyền brand-live" : e.message}`;
  }

  await setGoLive({
    brandId,
    tabId,
    sessionId,
    chatroomId: draft.chatroom_id || "",
    serverUrl,
    streamKey,
    title: sessionInfo.title,
    preparedAt: new Date().toISOString(),
    startedAt: null,
    liveAcceptedAt: null,
  });
  return {
    sessionId,
    chatroomId: draft.chatroom_id || "",
    title: sessionInfo.title,
    sessionInfo: sessionInfo.note,
    cover: coverId ? "ảnh của BE" : "giữ ảnh của phiên nháp",
    isTest: Boolean(config.live_is_test),
    products,
    serverUrl,
    streamKey,
    beStreamConfig,
  };
}

// Chạy trong trang (chrome.scripting) nên phải tự chứa mọi thứ. Bấm nút "Bắt đầu" của trang
// xem trước, rồi nút xác nhận nếu có hộp thoại. Chữ phải khớp nguyên vẹn.
async function pageClickStart(waitMs) {
  const START_RX = /^(bắt đầu|bắt đầu live|bắt đầu livestream|phát trực tiếp|start|start live|go live)$/i;
  const CONFIRM_RX = /^(bắt đầu|xác nhận|đồng ý|tiếp tục|ok|start|confirm|yes)$/i;
  const MODAL = "[role=dialog],[aria-modal=true],[class*=modal],[class*=Modal],[class*=dialog],[class*=Dialog]";
  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width && r.height && cs.visibility !== "hidden" && cs.display !== "none";
  };
  const buttons = (root) =>
    [...root.querySelectorAll("button,[role=button]")].filter(
      (b) => visible(b) && !b.disabled && b.getAttribute("aria-disabled") !== "true"
    );
  const modals = () => [...document.querySelectorAll(MODAL)].filter(visible);

  // Trang SPA vẽ nút sau khi tải dữ liệu phiên: chờ tối đa waitMs.
  let btn = null;
  for (let t = 0; t < waitMs && !btn; t += 300) {
    btn = buttons(document).find((b) => START_RX.test(norm(b.innerText))) || null;
    if (!btn) await sleep(300);
  }
  if (!btn) return { found: false };
  const label = norm(btn.innerText);
  btn.scrollIntoView({ block: "center" });
  btn.click();

  let confirm = null;
  for (let i = 0; i < 8 && !confirm; i += 1) {
    await sleep(300);
    confirm = modals().flatMap(buttons).find((b) => b !== btn && CONFIRM_RX.test(norm(b.innerText))) || null;
  }
  if (confirm) confirm.click();

  // Shopee báo lỗi bằng toast (vd. "Tài khoản của bạn đang thực hiện livestream trên một thiết bị khác"):
  // đọc lại để báo về BE đúng lý do.
  const TOAST = "[class*=toast],[class*=Toast],[class*=message],[class*=Message],[class*=notice],[class*=Notice],[role=alert]";
  let notice = "";
  for (let i = 0; i < 10 && !notice; i += 1) {
    await sleep(300);
    notice = [...document.querySelectorAll(TOAST)]
      .filter(visible)
      .map((el) => norm(el.innerText))
      .find((text) => text && text.length <= 300) || "";
  }
  return { found: true, label, confirmLabel: confirm ? norm(confirm.innerText) : null, notice };
}

// Bấm "Bắt đầu" trên trang xem trước của phiên như người dùng; trang tự gọi /live với đủ chữ ký.
// Thành công khi request /live của tab trả HTTP 200. → mô tả cách đã làm
async function startByButton(tabId, prepared, buttonWaitMs) {
  const { sessionId } = prepared;
  await openPage(tabId, LIVE_PREVIEW_PAGE_URL(sessionId));

  // Đồng hồ chờ /live bắt đầu từ đây nên phải đủ cho cả lúc chờ nút bật lên. Chỉ POST: trang có thể
  // GET cùng đường dẫn để hỏi trạng thái luồng, đếm nó là báo "đã lên live" sai.
  const watch = watchRequest(tabId, LIVE_START_URL_PATTERN, buttonWaitMs + LIVE_START_WAIT_MS, "POST");
  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    func: pageClickStart,
    args: [buttonWaitMs],
  });
  const clicked = res?.result;
  // Nút chỉ bật khi Shopee đã nhận luồng OBS: không thấy nút = OBS chưa đẩy luồng vào key này.
  if (!clicked?.found) {
    throw codedError(GO_LIVE_ERR_NO_STREAM, 'Không thấy nút "Bắt đầu" trên trang xem trước của phiên (Shopee chưa nhận luồng OBS?).');
  }
  const status = await watch;
  console.log("[go-live] button", { sessionId, ...clicked, status });
  const how = `bấm "${clicked.label}"${clicked.confirmLabel ? ` → "${clicked.confirmLabel}"` : ""}`;
  const shopeeSays = clicked.notice ? ` Shopee báo: "${clicked.notice}"` : "";
  const elsewhere = LIVE_ELSEWHERE_NOTICE_RX.test(clicked.notice || "");
  if (status !== 200) {
    const message = `Đã ${how} nhưng request /live ${status === null ? "không thấy" : `trả HTTP ${status}`}.${shopeeSays || " Kiểm tra trang live."}`;
    throw elsewhere ? codedError(GO_LIVE_ERR_LIVE_ELSEWHERE, message) : new Error(message);
  }
  // Shopee đã nhận lệnh: từ đây phiên có thể đã lên sóng dù xác nhận bên dưới chưa kịp thấy. Ghi lại
  // để lượt sau (BE thử lại) hỏi Shopee trước, không coi là phiên đã chết rồi chuẩn bị phiên mới.
  await setGoLive({ ...prepared, tabId, liveAcceptedAt: new Date().toISOString() });
  // Ngay sau khi lên live Shopee có lúc đẩy tab sang trang lỗi chống crawl (Page Unavailable): bật
  // phục hồi từ đây để tab tự quay về trang live, thay vì đợi tới finishStart (sau bước xác nhận).
  await armLiveRecovery(tabId, LIVE_PAGE_URL(sessionId));
  // HTTP 200 chưa chắc Shopee cho lên live (lỗi nằm trong body, vd. chưa nhận luồng OBS): hỏi lại Shopee.
  if (!(await confirmOnAir(tabId, sessionId))) {
    const message = `Đã ${how}, /live trả 200 nhưng phiên ${sessionId} vẫn là phiên nháp.${shopeeSays || " Shopee chưa nhận luồng OBS hoặc báo lỗi trên trang."}`;
    throw codedError(elsewhere ? GO_LIVE_ERR_LIVE_ELSEWHERE : GO_LIVE_ERR_NO_STREAM, message);
  }
  return how;
}

// Phiên `sessionId` đang thế nào, hỏi một lần:
//   "live"    tab đang ở trang live của phiên, hoặc Shopee trả đúng phiên này ở trạng thái đang live
//   "draft"   Shopee trả đúng phiên này, vẫn là phiên nháp
//   "other"   Shopee trả phiên khác, hoặc phiên này đã kết thúc: không rõ phiên này đã live hay chết
//   "unknown" không hỏi được (trang đang chuyển)
async function liveState(tabId, sessionId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.url?.startsWith(LIVE_PAGE_URL(sessionId))) return "live";
  try {
    const res = await callLivePage(tabId, LIVE_SESSION_PATH);
    const current = shopeeOk(res) ? res.body?.data?.session : null;
    if (!current) return "unknown";
    if (String(current.session_id) !== sessionId) return "other";
    if (current.status === LIVE_STATUS_DRAFT) return "draft";
    return current.status === LIVE_STATUS_LIVE ? "live" : "other";
  } catch {
    return "unknown";
  }
}

// Ngay sau khi bấm "Bắt đầu": phiên đã rời trạng thái nháp ("live" hoặc "other" đều tính, vì vừa bấm).
// Hỏi lại mỗi giây tới LIVE_ON_AIR_CONFIRM_MS. → true | false
async function confirmOnAir(tabId, sessionId) {
  for (let t = 0; t < LIVE_ON_AIR_CONFIRM_MS; t += LIVE_ON_AIR_POLL_MS) {
    await recoverLiveLocation(tabId); // tab bị đẩy sang Page Unavailable: kéo về trang live rồi hỏi tiếp
    const state = await liveState(tabId, sessionId);
    if (state === "live" || state === "other") return true;
    await sleep(LIVE_ON_AIR_POLL_MS);
  }
  return false;
}

// Lượt trước đã bấm: hỏi lại tới LIVE_ON_AIR_CONFIRM_MS cho tới khi rõ ("unknown" thì hỏi tiếp). → state
async function waitState(tabId, sessionId) {
  let state = "unknown";
  for (let t = 0; t < LIVE_ON_AIR_CONFIRM_MS; t += LIVE_ON_AIR_POLL_MS) {
    state = await liveState(tabId, sessionId);
    if (state === "live" || state === "other") return state;
    await sleep(LIVE_ON_AIR_POLL_MS);
  }
  return state;
}

export function getPreparedLive() {
  return getGoLive();
}

// Bắt đầu live phiên đã chuẩn bị. OBS phải đang đẩy luồng vào URL/key của phiên này.
// expectedSessionId (tự lên live theo lịch): phiên BE đang chờ, phải trùng phiên đã chuẩn bị;
// đã bắt đầu rồi thì báo xong luôn (lần trước bấm được nhưng báo về BE hỏng).
// buttonWaitMs: nút "Bắt đầu" chỉ bật khi Shopee đã nhận luồng của OBS, có thể mất vài chục giây.
// → { sessionId, chatroomId, method }
export async function startLive({ expectedSessionId = "", buttonWaitMs = LIVE_START_BUTTON_WAIT_MS } = {}) {
  const prepared = await getGoLive();
  if (!prepared?.sessionId) {
    // Theo lịch: phiên đã chuẩn bị bị bỏ (lượt trước thấy nó chết) → BE quay lại bước chuẩn bị.
    throw codedError(GO_LIVE_ERR_SESSION_STALE, "Chưa chuẩn bị phiên nào. Bấm Chuẩn bị trước.");
  }
  if (expectedSessionId && prepared.sessionId !== expectedSessionId) {
    throw codedError(
      GO_LIVE_ERR_SESSION_STALE,
      `Phiên đã chuẩn bị (${prepared.sessionId}) khác phiên lịch đang chờ (${expectedSessionId}): chuẩn bị lại.`
    );
  }
  if (prepared.startedAt && !expectedSessionId) {
    throw new Error(`Phiên ${prepared.sessionId} đã bắt đầu lúc ${prepared.startedAt}`);
  }

  const tabId = await chrome.tabs.get(prepared.tabId).then((t) => t.id, () => findLiveOriginTab());
  // Hỏi Shopee trước khi bấm. Lượt trước có thể đã lên live mà chưa kịp xác nhận (hoặc báo về BE
  // hỏng): báo xong luôn, không bấm lại, và không coi phiên là đã chết — chuẩn bị phiên mới sẽ gửi
  // key mới cho OBS và cắt sóng live đang chạy.
  const pressedBefore = Boolean(prepared.startedAt || prepared.liveAcceptedAt);
  const state = pressedBefore ? await waitState(tabId, prepared.sessionId) : await liveState(tabId, prepared.sessionId);
  if (state === "live" || (pressedBefore && state === "other")) {
    const started = { ...prepared, tabId, startedAt: prepared.startedAt || new Date().toISOString() };
    await setGoLive(started);
    return finishStart(tabId, started, "đã bắt đầu trước đó");
  }
  // Mỗi phiên có URL/key riêng: phiên đã chuẩn bị mà không còn là phiên nháp của Shopee (kết thúc ở
  // chỗ khác, kể cả bằng tay) thì key đó chết — bỏ đi để BE quay lại bước chuẩn bị.
  if (state !== "draft") {
    await setGoLive(null);
    throw codedError(
      GO_LIVE_ERR_SESSION_STALE,
      `Phiên đã chuẩn bị (${prepared.sessionId}) không còn là phiên nháp (${state}). Chuẩn bị lại để lấy URL/key mới.`
    );
  }
  const fresh = { ...prepared, tabId, startedAt: null, liveAcceptedAt: null };
  await setGoLive(fresh);
  // Tab có thể còn giữ ChatroomID của live trước: quên đi để chỉ bắt cái của phiên này.
  await forgetTabChatroom(tabId);
  const method = await startByButton(tabId, fresh, buttonWaitMs);
  const started = { ...(await getGoLive()), tabId, startedAt: new Date().toISOString() };
  await setGoLive(started);
  return finishStart(tabId, started, method);
}

// Phiên đã lên live: đưa tab về trang live, lấy ChatroomID thật và pin sản phẩm đầu trong giỏ.
// Pin hỏng không làm hỏng việc lên live (live đã lên sóng), chỉ trả lại trong `pin`.
// → { sessionId, chatroomId, method, pin: { itemId, name } | { error } }
async function finishStart(tabId, started, method) {
  await armLiveRecovery(tabId, LIVE_PAGE_URL(started.sessionId));
  // Pin, kết thúc live, lấy chatroom đều dựa vào URL trang đang live. Bấm nút thì trang tự chuyển.
  const now = await chrome.tabs.get(tabId);
  if (!now.url?.startsWith(LIVE_PAGE_URL(started.sessionId))) {
    await chrome.tabs.update(tabId, { url: LIVE_PAGE_URL(started.sessionId) });
  }
  await recoverLiveLocation(tabId);
  // ChatroomID thật mà trang live gọi (SPIM-…): BE thu bình luận bằng nó, và lúc tắt live extension
  // tìm tab theo đúng id này (findTabByChatroom). Không bắt được thì dùng id của phiên nháp.
  const captured = await getChatroomId(tabId, CHATROOM_WAIT_MS);
  const chatroomId = captured || started.chatroomId;
  if (!captured) console.warn("[go-live] chưa bắt được ChatroomID trên trang live, dùng id của phiên nháp", { chatroomId });
  await setGoLive({ ...(await getGoLive()), chatroomId });
  const pin = await pinFirstOnce(tabId, started.sessionId, started.brandId);
  return { sessionId: started.sessionId, chatroomId, method, pin };
}
