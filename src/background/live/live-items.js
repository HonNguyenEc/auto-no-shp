// Danh sách sản phẩm trong giỏ của phiên live, lấy từ trang live Shopee (dùng cho pin).
// GET live.shopee.vn/webapi/v1/session/<id>/host/items?visible=true&offset=&limit=
// Gọi trong tab live vì API cần header chống bot do trang sinh (xem page-api.js).

import { LIVE_ITEMS_MAX_PAGES, LIVE_ITEMS_PAGE_SIZE, LIVE_ITEMS_PATH } from "../../shared/config.js";
import { getLiveItems, setLiveItems } from "../../shared/storage.js";
import { callLivePage, findLiveTab, shopeeError, shopeeOk } from "./page-api.js";

const first = (...values) => values.find((v) => v !== undefined && v !== null && v !== "");

// Không có tài liệu về shape: tìm mảng sản phẩm theo các key hay gặp của Shopee.
function parsePage(body) {
  const data = body?.data ?? body;
  const items = Array.isArray(data)
    ? data
    : first(data?.items, data?.item_list, data?.list, data?.products) || [];
  const total = Number(first(data?.total, data?.total_count, data?.count));
  const hasMore = first(data?.has_more, data?.more);
  return { items: Array.isArray(items) ? items : [], total: Number.isFinite(total) ? total : null, hasMore };
}

// Một phần tử của host/items (cũng là body pin, xem live-pin.js):
//   { id: <số thứ tự trong giỏ>, item_id, shop_id, name, image, price_min: "728000" (VND),
//     price: {...}, item_basic: { name, images: [...] }, models: [{ normal_stock, ... }], ... }
// `raw` giữ nguyên object để gửi lại khi pin.
function normalize(raw, index) {
  const basic = raw?.item_basic || {};
  const models = Array.isArray(raw?.models) ? raw.models : [];
  const price = first(raw?.price_min, typeof raw?.price === "object" ? raw.price?.price_min : raw?.price);
  const stock = models.length
    ? models.reduce((sum, m) => sum + (Number(first(m.display_stock, m.normal_stock)) || 0), 0)
    : null;
  return {
    itemId: String(first(raw?.item_id, raw?.itemid) ?? ""),
    shopId: String(first(raw?.shop_id, raw?.shopid) ?? ""),
    name: String(first(raw?.name, basic.name) ?? ""),
    image: String(first(raw?.image, Array.isArray(basic.images) ? basic.images[0] : undefined) ?? ""),
    price: price !== undefined && price !== null ? Number(price) : null,
    stock,
    position: first(raw?.id, index + 1),
    raw,
  };
}

// `tab`: { tabId, sessionId } của trang live; bỏ trống thì lấy tab live đang xem.
// → { sessionId, fetchedAt, total, products }
export async function fetchLiveItems(tab = null) {
  const { tabId, sessionId } = tab || (await findLiveTab());
  const raws = [];

  for (let page = 0; page < LIVE_ITEMS_MAX_PAGES; page += 1) {
    const offset = page * LIVE_ITEMS_PAGE_SIZE;
    const res = await callLivePage(tabId, LIVE_ITEMS_PATH(sessionId, offset, LIVE_ITEMS_PAGE_SIZE), "GET");
    if (!shopeeOk(res)) throw new Error(`Shopee từ chối lấy sản phẩm (${shopeeError(res)})`);

    const { items, total, hasMore } = parsePage(res.body);
    if (page === 0) console.log("[live-items] trang đầu", { sessionId, sample: items[0], keys: Object.keys(res.body?.data ?? {}) });
    raws.push(...items);

    const done =
      items.length < LIVE_ITEMS_PAGE_SIZE || hasMore === false || (total !== null && raws.length >= total);
    if (done) break;
  }

  const value = {
    sessionId,
    fetchedAt: new Date().toISOString(),
    total: raws.length,
    products: raws.map(normalize),
  };
  await setLiveItems(value);
  console.log("[live-items]", { sessionId, total: value.total });
  return value;
}

export function getCachedLiveItems() {
  return getLiveItems();
}
