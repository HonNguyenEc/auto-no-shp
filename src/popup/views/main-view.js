import { ERR_AUTH_EXPIRED, MSG } from "../../shared/messages.js";
import { getPrefs, setPrefs } from "../../shared/storage.js";
import { $, addMinutes, el, formatTime, renderKv, setMsg, todayVn } from "../lib/dom.js";
import { call } from "../lib/rpc.js";
import { bindProducts, loadCachedProducts } from "./products-view.js";
import { bindGoLive, loadGoLive } from "./go-live-view.js";
import { bindRecorder, loadRecorder } from "./recorder-view.js";

const STATUS_LABELS = {
  scheduled: "Đã lên lịch",
  running: "Đang khởi động",
  live: "Đang live",
  ending: "Đang kết thúc",
  completed: "Hoàn tất",
  failed: "Lỗi",
  cancelled: "Đã huỷ",
};

// endTarget: nút "Kết thúc" tìm được ở lần bấm đầu { tabId, frameId, title, label }.
const state = { brandId: "", chatroomId: "", manual: null, confirmReplace: false, endTarget: null };
let ctx = null; // { onAuthExpired }
let bound = false;

// Lỗi hết phiên → về màn đăng nhập; lỗi khác → hiện ở ô thông báo.
async function guard(promise, msgNode) {
  try {
    return await promise;
  } catch (e) {
    if (e.code === ERR_AUTH_EXPIRED) {
      ctx.onAuthExpired(e.message);
    } else if (msgNode) {
      setMsg(msgNode, e.message, "error");
    }
    return undefined;
  }
}

async function activeTabId() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

// ---------------------------------------------------------------- brands
async function loadBrands() {
  const select = $("brand-select");
  const brands = await guard(call(MSG.LIST_BRANDS), $("schedule-msg"));
  if (!brands) return;
  if (!brands.length) {
    select.replaceChildren(el("option", { value: "", textContent: "Tài khoản chưa có brand" }));
    return;
  }
  select.replaceChildren(
    ...brands.map((b) =>
      el("option", {
        value: b.brand_id,
        textContent: `${b.brand_name || b.brand_id}${b.is_active === false ? " (tắt)" : ""}`,
      })
    )
  );
  const { brandId } = await getPrefs();
  select.value = brands.some((b) => b.brand_id === brandId) ? brandId : brands[0].brand_id;
  await selectBrand(select.value);
}

async function selectBrand(brandId) {
  state.brandId = brandId;
  state.confirmReplace = false;
  await setPrefs({ brandId });
  updatePushButton();
  await Promise.all([loadSchedules(), loadManualStatus(), loadAuto(), loadCachedProducts()]);
}

// ------------------------------------------------------------- schedules
async function loadSchedules() {
  const list = $("schedule-list");
  const msg = $("schedule-msg");
  list.replaceChildren();
  if (!state.brandId) return;
  setMsg(msg, "Đang tải lịch…");

  const items = await guard(call(MSG.LIST_SCHEDULES, { brandId: state.brandId, date: $("schedule-date").value }), msg);
  if (!items) return;
  setMsg(msg, items.length ? "" : "Không có lịch live trong ngày này.");

  list.replaceChildren(
    ...items.map((s) => {
      const end = addMinutes(s.expected_live_at || s.scheduled_at, s.duration_minutes || 0);
      const details = [s.platform, s.session_id && `session ${s.session_id}`, s.error_message].filter(Boolean);
      return el("li", {}, [
        el("span", { className: "time", textContent: `${formatTime(s.scheduled_at)}–${formatTime(end)}` }),
        el("span", { className: "detail", textContent: details.join(" · ") }),
        el("span", { className: `badge ${s.status}`, textContent: STATUS_LABELS[s.status] || s.status }),
      ]);
    })
  );
}

// -------------------------------------------------------------- chatroom
async function loadManualStatus() {
  state.manual = null;
  renderKv($("manual-status"), []);
  $("end-btn").hidden = true;
  if (!state.brandId) return;

  const status = await guard(call(MSG.MANUAL_STATUS, { brandId: state.brandId }), $("chat-msg"));
  if (!status) return;
  state.manual = status;
  const prefer = ["Ưu tiên chatroom", status.prefer_chatroom_comments ? "bật (BE)" : "tắt"];
  if (status.api_session_active) {
    renderKv($("manual-status"), [
      prefer,
      ["Phiên API", status.session_id || "—"],
      ["Đọc bình luận", status.chat_room_id ? `chatroom ${status.chat_room_id}` : "Shopee API"],
      ["Poll gần nhất", status.last_polled_at ? new Date(status.last_polled_at).toLocaleTimeString("vi-VN") : "—"],
    ]);
  } else if (status.active) {
    renderKv($("manual-status"), [
      prefer,
      ["BE đang thu", status.chat_room_id || "—"],
      ["Worker", status.worker_alive ? (status.polling ? "đang poll" : "sống") : "không chạy"],
      ["Poll gần nhất", status.last_polled_at ? new Date(status.last_polled_at).toLocaleTimeString("vi-VN") : "—"],
    ]);
    $("end-btn").hidden = false;
  } else {
    renderKv($("manual-status"), [prefer, ["BE đang thu", "Không có phiên live"]]);
  }
}

function updatePushButton() {
  const btn = $("push-btn");
  btn.disabled = !(state.brandId && state.chatroomId);
  btn.textContent = state.confirmReplace ? "Bấm lần nữa để thay" : "Gửi về BE";
}

async function capture(wait) {
  const tabId = await activeTabId();
  const msg = $("chat-msg");
  if (wait) setMsg(msg, "Đang chờ trang gọi API bình luận (tối đa 15s)…");

  try {
    const result = await call(MSG.CAPTURE_TAB, { tabId, wait });
    state.chatroomId = result.chatroomId || "";
    renderKv($("capture-result"), [
      ["Trang", result.host],
      ["ChatroomID", result.chatroomId || "Chưa bắt được"],
      ["Cookie", `${result.cookieCount} cookie${result.hasSellerSession ? ", có SPC_SC_SESSION" : ""}`],
    ]);
    if (wait) {
      setMsg(
        msg,
        result.chatroomId ? "Đã lấy ChatroomID. Cookie đầy đủ đã log ở console service worker." : "Chưa thấy ChatroomID. Mở phần bình luận của phiên live rồi thử lại.",
        result.chatroomId ? "ok" : "error"
      );
    }
  } catch (e) {
    state.chatroomId = "";
    renderKv($("capture-result"), []);
    // Lúc mở popup, tab không phải Shopee là chuyện bình thường: không báo lỗi.
    if (wait) setMsg(msg, e.message, "error");
  }
  state.confirmReplace = false;
  updatePushButton();
}

// Brand ưu tiên chatroom: gắn vào phiên API đang live, không kết thúc phiên đó.
async function attachToBe(msg) {
  $("push-btn").disabled = true;
  const res = await guard(call(MSG.CHATROOM_ATTACH, { brandId: state.brandId, chatRoomId: state.chatroomId }), msg);
  updatePushButton();
  if (!res) return;
  const how = res.mode === "manual" ? "mở phiên manual" : res.mode === "unchanged" ? "đang đọc sẵn" : `gắn vào phiên API ${res.session_id}`;
  setMsg(msg, `Đã gửi ${res.chat_room_id}: ${how}.`, "ok");
  await loadManualStatus();
}

async function pushChatroom() {
  const msg = $("chat-msg");
  const current = state.manual;
  if (current?.prefer_chatroom_comments) {
    await attachToBe(msg);
    return;
  }
  if (current?.active && current.chat_room_id === state.chatroomId) {
    setMsg(msg, "BE đang thu đúng chatroom này rồi.", "ok");
    return;
  }
  // start_manual_session kết thúc phiên manual đang chạy của brand: hỏi lại trước khi thay.
  if (current?.active && !state.confirmReplace) {
    state.confirmReplace = true;
    updatePushButton();
    setMsg(msg, `Brand đang thu ${current.chat_room_id}. Gửi sẽ kết thúc phiên đó.`, "error");
    return;
  }

  $("push-btn").disabled = true;
  const res = await guard(call(MSG.MANUAL_START, { brandId: state.brandId, chatRoomId: state.chatroomId }), msg);
  state.confirmReplace = false;
  updatePushButton();
  if (!res) return;
  setMsg(msg, `Đã gửi. BE bắt đầu thu bình luận (session ${res.session_id}).`, "ok");
  await loadManualStatus();
}

async function endManual() {
  const btn = $("end-btn");
  btn.disabled = true;
  const res = await guard(call(MSG.MANUAL_END, { brandId: state.brandId }), $("chat-msg"));
  btn.disabled = false;
  if (!res) return;
  setMsg($("chat-msg"), `Đã dừng. Tổng ${res.total_comments} bình luận.`, "ok");
  await loadManualStatus();
}

// ---------------------------------------------------------------- end live
function resetEndLive() {
  state.endTarget = null;
  $("end-live-btn").textContent = "Kết thúc live";
}

// Lần 1: tìm nút "Kết thúc" trên tab Shopee (chưa bấm). Lần 2: bấm đúng nút đó.
async function endLive() {
  const btn = $("end-live-btn");
  const msg = $("end-live-msg");
  btn.disabled = true;

  try {
    if (!state.endTarget) {
      const target = await call(MSG.LIVE_FIND_END);
      state.endTarget = target;
      btn.textContent = "Bấm lần nữa để kết thúc";
      const what = target.sessionId ? `phiên ${target.sessionId}` : `nút "${target.label}"`;
      setMsg(msg, `Thấy ${what} trên tab "${target.title}". Bấm lần nữa để kết thúc live.`, "error");
      return;
    }

    const { tabId, sessionId, frameId } = state.endTarget;
    resetEndLive();
    setMsg(msg, "Đang kết thúc live…");
    const res = await call(MSG.LIVE_END, { tabId, sessionId, frameId });
    if (!res.ended) {
      setMsg(msg, `Chưa xác nhận được live đã kết thúc (${res.detail}). Kiểm tra lại trang live.`, "error");
      return;
    }

    const how = res.method === "api" ? "qua API của trang" : `bằng nút trên trang (${res.detail})`;
    let text = `Đã kết thúc live${res.sessionId ? ` phiên ${res.sessionId}` : ""} ${how}.`;
    // Phiên manual không tự biết live đã tắt: dừng thu bình luận luôn.
    if (state.manual?.active && !state.manual.api_session_active) {
      const ended = await guard(call(MSG.MANUAL_END, { brandId: state.brandId }), msg);
      if (ended) text += ` BE đã dừng thu bình luận (${ended.total_comments} bình luận).`;
    }
    setMsg(msg, text, "ok");
    await loadManualStatus();
  } catch (e) {
    resetEndLive();
    setMsg(msg, e.message, "error");
  } finally {
    btn.disabled = false;
  }
}

// ------------------------------------------------------------ auto chatroom
const AUTO_STATE_LABELS = {
  ok: "OK",
  waiting: "Đang chờ",
  ended: "Đã kết thúc live",
  idle: "Không có live",
  off: "BE chưa bật",
  error: "Lỗi",
};

function renderAuto({ enabled, report }) {
  $("auto-toggle").checked = Boolean(enabled);
  const sameBrand = report && report.brandId === state.brandId;
  renderKv(
    $("auto-status"),
    sameBrand
      ? [
          ["Trạng thái", AUTO_STATE_LABELS[report.state] || report.state],
          ["Chi tiết", report.detail || "—"],
          ["Lúc", new Date(report.at).toLocaleTimeString("vi-VN")],
        ]
      : [["Trạng thái", enabled ? "Chưa chạy lần nào cho brand này" : "Đang tắt"]]
  );
}

async function loadAuto() {
  const auto = await guard(call(MSG.AUTO_GET));
  if (auto) renderAuto(auto);
}

async function runAutoNow() {
  const btn = $("auto-run-btn");
  btn.disabled = true;
  await guard(call(MSG.AUTO_RUN), $("chat-msg"));
  btn.disabled = false;
  await Promise.all([loadAuto(), loadManualStatus()]);
}

// ------------------------------------------------------------------ view
function bindOnce(onLogout) {
  if (bound) return;
  bound = true;
  $("brand-select").addEventListener("change", (e) => selectBrand(e.target.value));
  $("schedule-date").addEventListener("change", loadSchedules);
  $("capture-btn").addEventListener("click", async (e) => {
    e.target.disabled = true;
    await capture(true);
    e.target.disabled = false;
  });
  $("push-btn").addEventListener("click", pushChatroom);
  $("end-btn").addEventListener("click", endManual);
  $("end-live-btn").addEventListener("click", endLive);
  bindProducts(() => state.brandId);
  bindRecorder();
  bindGoLive(() => state.brandId);
  $("auto-toggle").addEventListener("change", async (e) => {
    await guard(call(MSG.AUTO_SET, { enabled: e.target.checked }));
    await loadAuto();
  });
  $("auto-run-btn").addEventListener("click", runAutoNow);
  $("logout-btn").addEventListener("click", async () => {
    await call(MSG.LOGOUT);
    onLogout();
  });
}

export async function showMainView({ user, backendUrl, onLogout, onAuthExpired }) {
  ctx = { onAuthExpired };
  $("login-view").hidden = true;
  $("main-view").hidden = false;

  $("user-name").textContent = user?.shop_name || user?.name || user?.email || "";
  $("user-meta").textContent = `${user?.email || ""} · ${user?.role || ""} · ${new URL(backendUrl).host}`;
  $("schedule-date").value = todayVn();
  setMsg($("chat-msg"), "");

  bindOnce(onLogout);
  await Promise.all([loadBrands(), capture(false), loadRecorder(), loadGoLive()]);
}
