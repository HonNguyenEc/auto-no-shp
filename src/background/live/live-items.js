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

// Trường chung cho pin; `raw` giữ nguyên object Shopee để dùng tiếp khi biết rõ shape.
function normalize(raw, index) {
  const item = raw?.item ?? raw?.item_basic ?? raw;
  const image = first(item?.image, item?.cover, item?.image_url, Array.isArray(item?.images) ? item.images[0] : undefined);
  return {
    itemId: String(first(item?.item_id, item?.itemid, item?.id, "")),
    shopId: String(first(item?.shop_id, item?.shopid, "")),
    name: first(item?.name, item?.title, item?.item_name, "") || "",
    image: image ? String(image) : "",
    price: first(item?.price, item?.price_min, item?.display_price) ?? null,
    stock: first(item?.stock, item?.normal_stock, item?.total_stock) ?? null,
    position: first(raw?.position, raw?.index, raw?.sequence, index + 1),
    raw,
  };
}

// → { sessionId, fetchedAt, total, products }
export async function fetchLiveItems() {
  const { tabId, sessionId } = await findLiveTab();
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
