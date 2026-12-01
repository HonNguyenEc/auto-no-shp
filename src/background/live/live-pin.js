// Pin (hiện) một sản phẩm trên phiên live Shopee, gọi trong tab trang live như trang tự làm:
//   POST live.shopee.vn/webapi/v1/session/<id>/show
//   body { item: "<JSON string của object sản phẩm, đúng như host/items trả về>" }
// Object sản phẩm lấy từ danh sách đã lưu (live-items.js).

import { callAppPin } from "./app-client.js";
import { liveUrl } from "./live-location.js";
import { fetchLiveItems, getCachedLiveItems } from "./live-items.js";
import { findLiveTab, shopeeError, shopeeOk } from "./page-api.js";

// Danh sách sản phẩm của brand, đúng phiên `sessionId` và đúng bộ sản phẩm hiện tại của brand.
// `refetch`: lấy lại khi thiếu / khác phiên / bộ đã đổi (pin theo BE); không thì báo người dùng
// tự bấm Lấy danh sách (pin bằng tay). → { list, fresh } — `fresh`: vừa lấy mới trong lần gọi này.
async function productsOf(brandId, tab, refetch) {
  const cached = await getCachedLiveItems(brandId);
  if (cached?.products?.length && cached.sessionId === tab.sessionId) return { list: cached, fresh: false };
  if (refetch) return { list: await fetchLiveItems(brandId, tab), fresh: true };
  if (!cached?.products?.length) {
    throw new Error("Chưa có danh sách sản phẩm của brand (hoặc bộ sản phẩm vừa đổi). Bấm Lấy danh sách.");
  }
  throw new Error(
    `Danh sách sản phẩm là của phiên ${cached.sessionId}, tab live đang ở phiên ${tab.sessionId}. Lấy lại danh sách.`
  );
}

// `tab`: { tabId, sessionId } của trang live; bỏ trống thì lấy tab live đang xem.
// `refetch`: tự lấy lại danh sách khi chưa có, khác phiên, bộ sản phẩm đổi, hoặc thiếu sản phẩm.
// → { sessionId, itemId, name }
export async function pinLiveItem(itemId, { brandId, tab = null, refetch = false } = {}) {
  const id = String(itemId || "").trim();
  if (!id) throw new Error("Thiếu item ID");
  if (!brandId) throw new Error("Chưa chọn brand");

  const live = tab || (await findLiveTab());
  const current = await chrome.tabs.get(live.tabId);
  const currentUrl = liveUrl(current.url);
  if (!currentUrl || new URL(currentUrl).searchParams.get("session") !== live.sessionId) {
    throw new Error("Tab đã rời đúng phiên live. Xử lý thông báo Shopee rồi quay lại trang live trước khi ghim.");
  }
  let { list, fresh } = await productsOf(brandId, live, refetch);
  let product = list.products.find((p) => p.itemId === id);
  // Giỏ có thể vừa được thêm sản phẩm sau lần lấy trước.
  if (!product && refetch && !fresh) {
    list = await fetchLiveItems(brandId, live);
    product = list.products.find((p) => p.itemId === id);
  }
  if (!product) throw new Error(`Sản phẩm ${id} không có trong giỏ của phiên ${live.sessionId}.`);

  const res = await callAppPin(live.tabId, live.sessionId, JSON.stringify(product.raw));
  console.log("[live-pin]", { sessionId: live.sessionId, itemId: id, status: res.status, body: res.body });
  if (!shopeeOk(res)) throw new Error(`Shopee từ chối pin (${shopeeError(res)})`);
  return { sessionId: live.sessionId, itemId: id, name: product.name };
}

// Pin sản phẩm đầu tiên trong giỏ (vị trí nhỏ nhất) của phiên vừa lên live. Lấy lại danh sách
// vì phiên mới thì danh sách đã lưu (nếu có) là của phiên trước. → { sessionId, itemId, name }
export async function pinFirstLiveItem({ brandId, tab }) {
  const { products } = await fetchLiveItems(brandId, tab);
  const first = [...products]
    .filter((p) => p.itemId)
    .sort((a, b) => (Number(a.position) || Infinity) - (Number(b.position) || Infinity))[0];
  if (!first) throw new Error(`Giỏ hàng của phiên ${tab.sessionId} trống, không có sản phẩm để pin.`);
  return pinLiveItem(first.itemId, { brandId, tab });
}
