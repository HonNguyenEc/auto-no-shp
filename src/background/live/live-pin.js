// Pin (hiện) một sản phẩm trên phiên live Shopee, gọi trong tab trang live như trang tự làm:
//   POST live.shopee.vn/webapi/v1/session/<id>/show
//   body { item: "<JSON string của object sản phẩm, đúng như host/items trả về>" }
// Object sản phẩm lấy từ danh sách đã lưu (live-items.js).

import { LIVE_SHOW_PATH } from "../../shared/config.js";
import { getLiveItems } from "../../shared/storage.js";
import { fetchLiveItems } from "./live-items.js";
import { callLivePage, findLiveTab, shopeeError, shopeeOk } from "./page-api.js";

// Danh sách sản phẩm của đúng phiên `sessionId`. `refetch`: lấy lại khi thiếu / khác phiên
// (pin theo BE); không thì báo người dùng tự bấm Lấy danh sách (pin bằng tay).
// → { list, fresh } — `fresh`: vừa lấy mới trong lần gọi này.
async function productsOf(tab, refetch) {
  const cached = await getLiveItems();
  if (cached?.products?.length && cached.sessionId === tab.sessionId) return { list: cached, fresh: false };
  if (refetch) return { list: await fetchLiveItems(tab), fresh: true };
  if (!cached?.products?.length) throw new Error("Chưa có danh sách sản phẩm. Bấm Lấy danh sách trước.");
  throw new Error(
    `Danh sách sản phẩm là của phiên ${cached.sessionId}, tab live đang ở phiên ${tab.sessionId}. Lấy lại danh sách.`
  );
}

// `tab`: { tabId, sessionId } của trang live; bỏ trống thì lấy tab live đang xem.
// `refetch`: tự lấy lại danh sách khi chưa có, khác phiên, hoặc thiếu sản phẩm.
// → { sessionId, itemId, name }
export async function pinLiveItem(itemId, { tab = null, refetch = false } = {}) {
  const id = String(itemId || "").trim();
  if (!id) throw new Error("Thiếu item ID");

  const live = tab || (await findLiveTab());
  let { list, fresh } = await productsOf(live, refetch);
  let product = list.products.find((p) => p.itemId === id);
  // Giỏ có thể vừa được thêm sản phẩm sau lần lấy trước.
  if (!product && refetch && !fresh) {
    list = await fetchLiveItems(live);
    product = list.products.find((p) => p.itemId === id);
  }
  if (!product) throw new Error(`Sản phẩm ${id} không có trong giỏ của phiên ${live.sessionId}.`);

  const res = await callLivePage(live.tabId, LIVE_SHOW_PATH(live.sessionId), "POST", { item: JSON.stringify(product.raw) });
  console.log("[live-pin]", { sessionId: live.sessionId, itemId: id, status: res.status, body: res.body });
  if (!shopeeOk(res)) throw new Error(`Shopee từ chối pin (${shopeeError(res)})`);
  return { sessionId: live.sessionId, itemId: id, name: product.name };
}
