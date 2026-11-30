import { CHATROOM_RX, CHATROOM_URL_PATTERN } from "../../shared/config.js";

const storageKey = (tabId) => `chatroom:${tabId}`;
// ChatroomID bắt gần nhất ở bất kỳ tab nào: { chatroomId, tabId, at } — dùng cho chế độ tự động.
const LATEST_KEY = "chatroom:latest";

// Bắt ChatroomID từ request comment của mọi tab, lưu theo tabId.
export function registerChatroomCapture() {
  chrome.webRequest.onBeforeRequest.addListener(
    (details) => {
      if (details.tabId < 0) return;
      const m = CHATROOM_RX.exec(details.url);
      if (!m) return;
      const chatroomId = decodeURIComponent(m[1]);
      chrome.storage.session.set({
        [storageKey(details.tabId)]: chatroomId,
        [LATEST_KEY]: { chatroomId, tabId: details.tabId, at: Date.now() },
      });
    },
    { urls: [CHATROOM_URL_PATTERN] }
  );

  chrome.tabs.onRemoved.addListener((tabId) => {
    chrome.storage.session.remove(storageKey(tabId));
  });
}

// Request đã chạy trước khi service worker khởi động: đọc Resource Timing của trang (kể cả iframe).
async function fromPerformance(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: (source) => {
        const rx = new RegExp(source);
        const hit = performance
          .getEntriesByType("resource")
          .map((e) => e.name)
          .reverse()
          .find((u) => rx.test(u));
        return hit ? decodeURIComponent(rx.exec(hit)[1]) : null;
      },
      args: [CHATROOM_RX.source],
    });
    return results.map((r) => r.result).find(Boolean) || null;
  } catch (e) {
    console.warn("[chatroom] executeScript failed:", e.message);
    return null;
  }
}

function waitForCapture(tabId, timeoutMs) {
  const key = storageKey(tabId);
  return new Promise((resolve) => {
    const onChanged = (changes) => {
      if (!changes[key]?.newValue) return;
      clearTimeout(timer);
      chrome.storage.session.onChanged.removeListener(onChanged);
      resolve(changes[key].newValue);
    };
    const timer = setTimeout(() => {
      chrome.storage.session.onChanged.removeListener(onChanged);
      resolve(null);
    }, timeoutMs);
    chrome.storage.session.onChanged.addListener(onChanged);
  });
}

// waitMs = 0: chỉ trả cái đã có, không chờ.
export async function getChatroomId(tabId, waitMs) {
  const key = storageKey(tabId);
  const stored = (await chrome.storage.session.get(key))[key];
  if (stored) return stored;

  const fromPerf = await fromPerformance(tabId);
  if (fromPerf) {
    await chrome.storage.session.set({ [key]: fromPerf });
    return fromPerf;
  }
  return waitMs > 0 ? waitForCapture(tabId, waitMs) : null;
}

// ChatroomID mà một tab còn mở vẫn đang gọi trong `maxAgeMs` gần nhất, hoặc null.
export async function getLatestChatroom(maxAgeMs) {
  const latest = (await chrome.storage.session.get(LATEST_KEY))[LATEST_KEY];
  if (!latest || Date.now() - latest.at > maxAgeMs) return null;
  try {
    await chrome.tabs.get(latest.tabId);
  } catch {
    return null; // tab đã đóng
  }
  return latest;
}

// Tab còn mở đang phát chatroom `chatroomId` (theo ChatroomID đã bắt của từng tab), hoặc null.
export async function findTabByChatroom(chatroomId) {
  const all = await chrome.storage.session.get(null);
  for (const [key, value] of Object.entries(all)) {
    if (key === LATEST_KEY || !key.startsWith("chatroom:") || value !== chatroomId) continue;
    try {
      return await chrome.tabs.get(Number(key.slice("chatroom:".length)));
    } catch {
      // tab đã đóng
    }
  }
  return null;
}

// Quên ChatroomID đã bắt của tab (tab sắp sang phiên live khác: cái cũ không còn đúng).
export async function forgetTabChatroom(tabId) {
  await chrome.storage.session.remove(storageKey(tabId));
}

// ChatroomID đã bắt của một tab, hoặc null.
export async function getTabChatroom(tabId) {
  const key = storageKey(tabId);
  return (await chrome.storage.session.get(key))[key] || null;
}
