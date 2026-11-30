import { SHOPEE_PAGE_RX } from "../../shared/config.js";
import { getChatroomId } from "./chatroom.js";

async function getCookies(url) {
  const cookies = await chrome.cookies.getAll({ url });
  return {
    cookies: cookies.map(({ name, value, domain, path, httpOnly, secure, expirationDate }) => ({
      name, value, domain, path, httpOnly, secure, expirationDate,
    })),
    cookieHeader: cookies.map((c) => `${c.name}=${c.value}`).join("; "),
  };
}

// Lấy cookie + ChatroomID của tab Shopee. Cookie chỉ log ở console service worker,
// chưa gửi BE (BE chưa có endpoint nhận cookie).
export async function captureTab(tabId, waitMs) {
  const tab = await chrome.tabs.get(tabId);
  if (!tab?.url || !SHOPEE_PAGE_RX.test(tab.url)) {
    throw new Error("Tab hiện tại không phải trang *.shopee.vn");
  }
  const url = new URL(tab.url);
  const [{ cookies, cookieHeader }, chatroomId] = await Promise.all([
    getCookies(tab.url),
    getChatroomId(tab.id, waitMs),
  ]);

  console.log("[capture]", { pageUrl: tab.url, chatroomId, cookieHeader, cookies });

  const sellerSession = cookies.find((c) => c.name === "SPC_SC_SESSION");
  return {
    pageUrl: tab.url,
    host: url.host,
    sessionId: url.searchParams.get("session") || url.searchParams.get("sessionId") || null,
    chatroomId,
    cookieCount: cookies.length,
    hasSellerSession: Boolean(sellerSession),
    capturedAt: new Date().toISOString(),
  };
}
