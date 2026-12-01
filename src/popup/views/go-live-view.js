// Thẻ "Tự lên live": Chuẩn bị (thông tin + giỏ hàng + URL/key) rồi Bắt đầu live (bấm hai lần).
import { MSG } from "../../shared/messages.js";
import { $, renderKv, setMsg } from "../lib/dom.js";
import { call } from "../lib/rpc.js";

let confirmStart = false;

const maskKey = (key) => (key.length > 24 ? `${key.slice(0, 24)}…` : key);

function renderPrepared(p) {
  const btn = $("go-live-start-btn");
  if (!p?.sessionId) {
    renderKv($("go-live-status"), []);
    btn.disabled = true;
    return;
  }
  renderKv($("go-live-status"), [
    ["Phiên", `${p.sessionId}${p.startedAt ? " (đã bắt đầu)" : " (nháp)"}`],
    ["Tiêu đề", p.title || "—"],
    ["Server", p.serverUrl],
    ["Key", maskKey(p.streamKey)],
    ["Chuẩn bị lúc", new Date(p.preparedAt).toLocaleTimeString("vi-VN")],
  ]);
  btn.disabled = Boolean(p.startedAt);
}

export async function loadGoLive() {
  try {
    renderPrepared(await call(MSG.GO_LIVE_GET));
  } catch {
    renderPrepared(null);
  }
  await loadGoLiveAuto();
}

async function prepare(brandId) {
  const msg = $("go-live-msg");
  const btn = $("go-live-prepare-btn");
  btn.disabled = true;
  confirmStart = false;
  $("go-live-start-btn").textContent = "Bắt đầu live";
  setMsg(msg, "Đang chuẩn bị phiên…");
  try {
    const r = await call(MSG.GO_LIVE_PREPARE, { brandId });
    const items = r.products
      ? `bộ "${r.products.setName}", giỏ ${r.products.count} sản phẩm${r.products.failed ? `, ${r.products.failed} lỗi khi gắn` : ""}`
      : "BE chưa chọn bộ sản phẩm, giữ giỏ hiện có";
    setMsg(
      msg,
      `Đã chuẩn bị phiên ${r.sessionId}${r.isTest ? " (thử nghiệm)" : ""}: thông tin phiên ${r.sessionInfo}; ${items}; ảnh bìa: ${r.cover}. Key gửi BE: ${r.beStreamConfig}.`,
      "ok"
    );
  } catch (e) {
    setMsg(msg, e.message, "error");
  } finally {
    btn.disabled = false;
    await loadGoLive();
  }
}

async function start() {
  const msg = $("go-live-msg");
  const btn = $("go-live-start-btn");
  if (!confirmStart) {
    confirmStart = true;
    btn.textContent = "Bấm lần nữa để lên live";
    setMsg(msg, "OBS đã đẩy luồng vào key của phiên này chưa? Bấm lần nữa để lên live.", "error");
    return;
  }
  confirmStart = false;
  btn.textContent = "Bắt đầu live";
  btn.disabled = true;
  setMsg(msg, "Đang bắt đầu live…");
  try {
    const r = await call(MSG.GO_LIVE_START);
    const pin = r.pin?.itemId
      ? ` Đã pin sản phẩm đầu: ${r.pin.name || r.pin.itemId}.`
      : ` Chưa pin được sản phẩm đầu: ${r.pin?.error || "không rõ"}.`;
    setMsg(msg, `Đã lên live phiên ${r.sessionId} (${r.method})${r.chatroomId ? `, chatroom ${r.chatroomId}` : ""}.${pin}`, "ok");
  } catch (e) {
    setMsg(msg, e.message, "error");
  } finally {
    await loadGoLive();
  }
}

function renderGoLiveAuto({ enabled, report }) {
  $("go-live-auto-toggle").checked = Boolean(enabled);
  const status = $("go-live-auto-status");
  if (!report) {
    status.textContent = "";
    return;
  }
  const at = new Date(report.at).toLocaleTimeString("vi-VN");
  status.textContent = `${at} · ${report.step}: ${report.detail}`;
  status.className = report.ok ? "ok" : "error";
}

async function loadGoLiveAuto() {
  try {
    renderGoLiveAuto(await call(MSG.GO_LIVE_AUTO_GET));
  } catch {
    // service worker chưa sẵn sàng: lần mở popup sau sẽ hiện
  }
}

export function bindGoLive(getBrandId) {
  $("go-live-prepare-btn").addEventListener("click", () => prepare(getBrandId()));
  $("go-live-start-btn").addEventListener("click", start);
  $("go-live-auto-toggle").addEventListener("change", async (e) => {
    await call(MSG.GO_LIVE_AUTO_SET, { enabled: e.target.checked });
    await loadGoLiveAuto();
  });
  // Tự lên live chạy nền: cập nhật khi service worker ghi lại kết quả hoặc phiên đã chuẩn bị.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.goLiveReport) loadGoLiveAuto();
    if (changes.goLive) loadGoLive();
  });
}
