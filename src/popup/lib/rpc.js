// Gửi message tới service worker; ném lỗi (kèm code) khi handler thất bại.
export async function call(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...payload });
  if (!res) throw new Error("Service worker không phản hồi");
  if (!res.ok) {
    const err = new Error(res.error || "Lỗi không xác định");
    err.code = res.code;
    throw err;
  }
  return res.data;
}
