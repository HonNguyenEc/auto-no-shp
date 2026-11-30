// Thẻ "Ghi API Shopee": bật/tắt ghi, tải log JSON để dò luồng lên live (xem api-recorder.js).
import { MSG } from "../../shared/messages.js";
import { $, setMsg } from "../lib/dom.js";
import { call } from "../lib/rpc.js";

function render({ enabled, count, tabs }) {
  $("rec-toggle").checked = enabled;
  $("rec-status").textContent = enabled
    ? `Đang ghi ${tabs} tab Shopee · ${count} request`
    : `Đang tắt · ${count} request trong log`;
}

async function run(fn) {
  try {
    const state = await fn();
    if (state) render(state);
  } catch (e) {
    setMsg($("rec-msg"), e.message, "error");
  }
}

export function loadRecorder() {
  return run(() => call(MSG.REC_GET));
}

async function download() {
  const entries = await call(MSG.REC_LOG);
  if (!entries.length) {
    setMsg($("rec-msg"), "Log trống.", "error");
    return;
  }
  const blob = new Blob([JSON.stringify(entries, null, 2)], { type: "application/json" });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const a = Object.assign(document.createElement("a"), {
    href: URL.createObjectURL(blob),
    download: `shopee-api-log-${stamp}.json`,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  setMsg($("rec-msg"), `Đã tải ${entries.length} request, đã che header/token nhạy cảm. Kiểm tra log trước khi chia sẻ.`, "ok");
}

export function bindRecorder() {
  $("rec-toggle").addEventListener("change", (e) => run(() => call(MSG.REC_SET, { enabled: e.target.checked })));
  $("rec-download-btn").addEventListener("click", () => run(download));
  $("rec-clear-btn").addEventListener("click", () => run(() => call(MSG.REC_CLEAR)));
}
