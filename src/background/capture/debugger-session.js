// Một tab chỉ gắn được một phiên chrome.debugger của extension, nhưng nhiều module cần nó
// (ghi API, chặn hộp "Leave site?"). Đếm theo chủ: gắn khi chủ đầu tiên cần, gỡ khi chủ cuối thôi.

const PROTOCOL = "1.3";
const owners = new Map(); // tabId → Set<owner>

// → true nếu tab đã được gắn (mới gắn hoặc đang gắn sẵn).
export async function acquireDebugger(tabId, owner) {
  const set = owners.get(tabId);
  if (set?.size) {
    set.add(owner);
    return true;
  }
  owners.set(tabId, new Set([owner]));
  try {
    await chrome.debugger.attach({ tabId }, PROTOCOL);
  } catch (e) {
    // Service worker khởi động lại khi debugger của chính extension vẫn còn gắn: dùng tiếp.
    if (!/already attached/i.test(e.message)) {
      owners.get(tabId)?.delete(owner);
      console.warn("[debugger] không gắn được tab", tabId, e.message);
      return false;
    }
  }
  return true;
}

export async function releaseDebugger(tabId, owner) {
  const set = owners.get(tabId);
  if (!set?.delete(owner) || set.size) return;
  owners.delete(tabId);
  await chrome.debugger.detach({ tabId }).catch(() => {});
}

export function sendDebugger(tabId, method, params = {}) {
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

// Debugger bị gỡ ngoài ý muốn (tab đóng, người dùng bấm "Huỷ" trên thanh gỡ lỗi): mọi chủ mất nó.
export function registerDebuggerSession() {
  chrome.debugger.onDetach.addListener(({ tabId }) => owners.delete(tabId));
  chrome.tabs.onRemoved.addListener((tabId) => owners.delete(tabId));
}
