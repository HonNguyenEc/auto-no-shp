// Danh sách sản phẩm trong giỏ của phiên live, lấy từ trang live Shopee (dùng cho pin).
// GET live.shopee.vn/webapi/v1/session/<id>/host/items?visible=true&offset=&limit=
// Gọi trong tab live vì API cần header chống bot do trang sinh (xem page-api.js).
//
// Danh sách lưu theo brand, kèm bộ sản phẩm (active_item_set_id của BE) lúc lấy. Bộ của brand đổi
// thì danh sách cũ bị bỏ: pin theo BE tự lấy lại, popup báo lấy lại.

import { LIVE_ITEMS_MAX_PAGES, LIVE_ITEMS_PAGE_SIZE, LIVE_ITEMS_PATH, LIVE_ITEMS_SET_CACHE_MS } from "../../shared/config.js";
import { getLiveItems, setLiveItems } from "../../shared/storage.js";
import { getLiveConfig } from "../api/go-live-api.js";
import { callLivePage, findLiveTab, shopeeError, shopeeOk } from "./page-api.js";

// brandId → { setId, at }
const setCache = new Map();

// Bộ sản phẩm hiện tại của brand theo BE ("" khi chưa chọn), nhớ LIVE_ITEMS_SET_CACHE_MS.
async function activeSetId(brandId) {
  const hit = setCache.get(brandId);
  if (hit && Date.now() - hit.at < LIVE_ITEMS_SET_CACHE_MS) return hit.setId;
  const config = await getLiveConfig(brandId);
  const setId = String(config?.active_item_set_id || "").trim();
  setCache.set(brandId, { setId, at: Date.now() });
  return setId;
}

// Biết bộ sản phẩm của brand từ chỗ khác (Chuẩn bị live vừa đọc config): ghi nhớ, và bỏ danh sách
// đã lưu nếu là của bộ khác.
export async function syncLiveItemsSet(brandId, setId) {
  setCache.set(brandId, { setId, at: Date.now() });
  const cached = await getLiveItems(brandId);
  if (cached && cached.setId !== setId) {
    await setLiveItems(brandId, null);
    console.log("[live-items] bộ sản phẩm đổi, bỏ danh sách cũ", { brandId, from: cached.setId, to: setId });
  }
}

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
// → { brandId, setId, sessionId, fetchedAt, total, products }
export async function fetchLiveItems(brandId, tab = null) {
  if (!brandId) throw new Error("Chưa chọn brand");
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
    brandId,
    // Không hỏi được BE thì lưu null: lần đọc sau so lại với bộ thật và lấy lại nếu cần.
    setId: await activeSetId(brandId).catch(() => null),
    sessionId,
    fetchedAt: new Date().toISOString(),
    total: raws.length,
    products: raws.map(normalize),
  };
  await setLiveItems(brandId, value);
  console.log("[live-items]", { brandId, setId: value.setId, sessionId, total: value.total });
  return value;
}

// Danh sách đã lưu của brand, null khi chưa có hoặc bộ sản phẩm của brand đã đổi (bỏ luôn).
// Không hỏi được BE thì vẫn trả danh sách đang có.
export async function getCachedLiveItems(brandId) {
  if (!brandId) return null;
  const cached = await getLiveItems(brandId);
  if (!cached) return null;
  let setId;
  try {
    setId = await activeSetId(brandId);
  } catch (e) {
    console.warn("[live-items] không đọc được bộ sản phẩm của brand:", e.message);
    return cached;
  }
  if (cached.setId === setId) return cached;
  await syncLiveItemsSet(brandId, setId);
  return null;
}
