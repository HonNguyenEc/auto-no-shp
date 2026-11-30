// Thẻ "Sản phẩm phiên live": lấy giỏ hàng của phiên từ trang live Shopee (dùng cho pin).
import { MSG } from "../../shared/messages.js";
import { $, el, setMsg } from "../lib/dom.js";
import { call } from "../lib/rpc.js";

let cached = null; // { sessionId, fetchedAt, total, products }
let pinnedId = ""; // sản phẩm ghim thành công gần nhất (trong lần mở popup này)

const vnd = new Intl.NumberFormat("vi-VN");

async function pin(product, btn) {
  const msg = $("items-msg");
  btn.disabled = true;
  setMsg(msg, `Đang ghim ${product.name}…`);
  try {
    await call(MSG.LIVE_ITEM_PIN, { itemId: product.itemId });
    pinnedId = product.itemId;
    setMsg(msg, `Đã ghim: ${product.name}`, "ok");
    render();
  } catch (e) {
    setMsg(msg, e.message, "error");
    btn.disabled = false;
  }
}

function render() {
  const list = $("items-list");
  const q = $("items-search").value.trim().toLowerCase();
  const products = cached?.products || [];
  const shown = q
    ? products.filter((p) => p.name.toLowerCase().includes(q) || p.itemId.includes(q))
    : products;

  $("items-meta").textContent = cached
    ? `Phiên ${cached.sessionId} · ${cached.total} sản phẩm · lấy lúc ${new Date(cached.fetchedAt).toLocaleTimeString("vi-VN")}`
    : "Chưa lấy danh sách.";

  list.replaceChildren(
    ...shown.map((p) => {
      const btn = el("button", { className: "pin", textContent: p.itemId === pinnedId ? "Đã ghim" : "Ghim" });
      btn.addEventListener("click", () => pin(p, btn));
      const sub = [p.itemId, p.price !== null ? `${vnd.format(p.price)}đ` : "", p.stock !== null ? `kho ${p.stock}` : ""]
        .filter(Boolean)
        .join(" · ");
      return el("li", { className: p.itemId === pinnedId ? "pinned" : "" }, [
        el("span", { className: "pos", textContent: String(p.position ?? "") }),
        p.image ? el("img", { src: imageUrl(p.image), alt: "", loading: "lazy" }) : el("span", { className: "noimg" }),
        el("span", { className: "info" }, [
          el("span", { className: "name", textContent: p.name || "(không tên)", title: p.name }),
          el("span", { className: "id", textContent: sub }),
        ]),
        btn,
      ]);
    })
  );
}

// Shopee thường trả mã ảnh (hash) thay vì URL đầy đủ.
function imageUrl(image) {
  return /^https?:\/\//.test(image) ? image : `https://down-vn.img.susercontent.com/file/${image}_tn`;
}

async function fetchItems() {
  const btn = $("items-fetch-btn");
  const msg = $("items-msg");
  btn.disabled = true;
  setMsg(msg, "Đang lấy sản phẩm từ trang live…");
  try {
    cached = await call(MSG.LIVE_ITEMS_FETCH);
    setMsg(msg, cached.total ? "" : "Phiên live chưa có sản phẩm nào trong giỏ.");
    render();
  } catch (e) {
    setMsg(msg, e.message, "error");
  } finally {
    btn.disabled = false;
  }
}

export function bindProducts() {
  $("items-fetch-btn").addEventListener("click", fetchItems);
  $("items-search").addEventListener("input", render);
}

export async function loadCachedProducts() {
  try {
    cached = await call(MSG.LIVE_ITEMS_GET);
  } catch {
    cached = null;
  }
  render();
}
