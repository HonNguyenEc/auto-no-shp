// Adapter thử nghiệm cho bundle đã đối chiếu từ log. Chạy trong MAIN, tự chứa.
// Chỉ dùng instance đã được app khởi tạo; không tạo client, không sao chép chữ ký.
export async function pageAppPin(sessionId, item) {
  const fail = (code, message) => ({ status: 0, body: { err_code: code, err_msg: message }, transport: "app-client" });
  if (location.origin !== "https://live.shopee.vn" || location.pathname !== "/pc/live" ||
      new URL(location.href).searchParams.get("session") !== sessionId) {
    return fail("WRONG_LIVE_PAGE", "Tab đã rời đúng phiên live. Kiểm tra trang Shopee trước khi ghim.");
  }
  const build = "1f51cc1e4c4c4748fa84";
  if (![...document.scripts].some((script) => {
    try {
      const url = new URL(script.src);
      return url.origin === location.origin && url.pathname === `/pc/static/js/bundle.${build}.js`;
    } catch { return false; }
  })) return fail("UNSUPPORTED_LIVE_APP", "Phiên bản app Shopee chưa được hỗ trợ; không gửi request pin.");

  try {
    const chunks = window.webpackJsonp;
    if (!Array.isArray(chunks) || chunks.push === Array.prototype.push) {
      return fail("APP_CLIENT_NOT_READY", "Client Shopee chưa sẵn sàng.");
    }
    let runtime;
    const id = `livestream_connector_${crypto.randomUUID()}`;
    const payload = [[], { [id]: (_module, _exports, require) => { runtime = require; } }, [[id]]];
    try {
      chunks.push(payload);
    } finally {
      // Xoá module chẩn đoán; không đụng module/client của Shopee.
      if (runtime?.m) delete runtime.m[id];
      if (runtime?.c) delete runtime.c[id];
      const index = chunks.indexOf(payload);
      if (index >= 0) chunks.splice(index, 1);
    }
    const client = runtime?.c?.[6]?.exports?.e;
    const base = client?.defaults?.baseURL;
    if (typeof client?.post !== "function" || typeof base !== "string" ||
        !client.interceptors?.request || !client.interceptors?.response) {
      return fail("APP_CLIENT_NOT_READY", "Không tìm được client Shopee đã khởi tạo; không gửi request pin.");
    }
    const baseUrl = new URL(base, location.origin);
    if (baseUrl.origin !== location.origin || baseUrl.pathname.replace(/\/$/, "") !== "/webapi/v1") {
      return fail("UNSUPPORTED_LIVE_APP", "Client không trỏ tới API live dự kiến.");
    }
    const result = await client.post(`/session/${encodeURIComponent(sessionId)}/show`, { item }, { timeout: 15000 });
    if (!Array.isArray(result) || !result.length || result.length > 2) {
      return fail("UNKNOWN_PIN_RESULT", "Kết quả pin không đúng định dạng. Kiểm tra sản phẩm trên trang; không tự gửi lại.");
    }
    const [error, data] = result;
    if (error === null && result.length === 2) {
      return { status: 200, body: { err_code: 0, data: data ?? null }, transport: "app-client" };
    }
    if (!error) return fail("UNKNOWN_PIN_RESULT", "Chưa xác định được kết quả pin; không tự gửi lại.");
    const raw = error.raw;
    return {
      status: error.type === 2 ? 200 : Number(raw?.status ?? raw?.response?.status) || 0,
      body: { err_code: raw?.code ?? raw?.error ?? "APP_CLIENT_ERROR", err_msg: String(error.message || "Shopee từ chối pin") },
      transport: "app-client",
    };
  } catch {
    return fail("UNKNOWN_PIN_RESULT", "Client pin bị lỗi hoặc trang đã chuyển hướng. Kiểm tra Shopee; không tự gửi lại.");
  }
}

export async function callAppPin(tabId, sessionId, item) {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId }, world: "MAIN", func: pageAppPin, args: [sessionId, item],
    });
    return result?.result || { status: 0, body: { err_code: "UNKNOWN_PIN_RESULT", err_msg: "Không nhận được kết quả pin từ trang." } };
  } catch {
    return { status: 0, body: { err_code: "UNKNOWN_PIN_RESULT", err_msg: "Tab đã đóng/chuyển hướng hoặc không chạy được client. Kiểm tra trang trước khi thử lại." } };
  }
}