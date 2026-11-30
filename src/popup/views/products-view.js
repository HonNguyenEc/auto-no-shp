// Thẻ "Sản phẩm phiên live": lấy giỏ hàng của phiên từ trang live Shopee (dùng cho pin).
import { MSG } from "../../shared/messages.js";
import { $, el, setMsg } from "../lib/dom.js";
import { call } from "../lib/rpc.js";

let cached = null; // { brandId, setId, sessionId, fetchedAt, total, products }
let getBrandId = () => "";
let pinnedId = ""; // sản phẩm ghim thành công gần nhất (trong lần mở popup này)

const vnd = new Intl.NumberFormat("vi-VN");

async function pin(product, btn) {
  const msg = $("items-msg");
  btn.disabled = true;
  setMsg(msg, `Đang ghim ${product.name}…`);
  try {
    await call(MSG.LIVE_ITEM_PIN, { brandId: getBrandId(), itemId: product.itemId });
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
    ? [
        `Phiên ${cached.sessionId}`,
        cached.setId ? `bộ ${cached.setId}` : "",
        `${cached.total} sản phẩm`,
        `lấy lúc ${new Date(cached.fetchedAt).toLocaleTimeString("vi-VN")}`,
      ]
        .filter(Boolean)
        .join(" · ")
    : "Chưa có danh sách của brand này (hoặc bộ sản phẩm vừa đổi). Bấm Lấy danh sách.";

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
    cached = await call(MSG.LIVE_ITEMS_FETCH, { brandId: getBrandId() });
    setMsg(msg, cached.total ? "" : "Phiên live chưa có sản phẩm nào trong giỏ.");
    render();
  } catch (e) {
    setMsg(msg, e.message, "error");
  } finally {
    btn.disabled = false;
  }
}

// ------------------------------------------------------------ pin theo BE
function renderPinAuto({ enabled, report }) {
  $("pin-auto-toggle").checked = Boolean(enabled);
  const status = $("pin-auto-status");
  if (!enabled) {
    status.textContent = report?.ok === false ? `Đang tắt · ${report.detail}` : "Đang tắt: BE quyết định pin nhưng extension không pin.";
    status.className = "muted";
    return;
  }
  if (!report) {
    status.textContent = "Đang chờ BE (mỗi 2s khi có tab trang live mở).";
    status.className = "muted";
    return;
  }
  if (report.ok && report.itemId && report.itemId !== pinnedId) {
    pinnedId = report.itemId;
    render();
  }
  const at = new Date(report.at).toLocaleTimeString("vi-VN");
  const what = report.name || report.itemId || "";
  status.textContent = report.ok
    ? `${at} · Đã ghim: ${what} (${report.detail})`
    : `${at} · ${what ? `${what}: ` : ""}${report.detail}`;
  status.className = report.ok ? "ok" : "error";
}

async function loadPinAuto() {
  try {
    renderPinAuto(await call(MSG.PIN_AUTO_GET));
  } catch {
    // service worker chưa sẵn sàng: bỏ qua, lần mở popup sau sẽ hiện
  }
}

// `brandIdFn`: brand đang chọn ở popup (danh sách lưu theo brand).
export function bindProducts(brandIdFn) {
  getBrandId = brandIdFn;
  $("items-fetch-btn").addEventListener("click", fetchItems);
  $("items-search").addEventListener("input", render);
  $("pin-auto-toggle").addEventListener("change", async (e) => {
    await call(MSG.PIN_AUTO_SET, { enabled: e.target.checked });
    await loadPinAuto();
  });
  // Pin theo BE chạy nền: cập nhật kết quả và danh sách khi service worker ghi lại.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.pinReport) loadPinAuto();
    if (changes.liveItems) loadCachedProducts();
  });
}

export async function loadCachedProducts() {
  await loadLiveLocations();
  try {
    cached = await call(MSG.LIVE_ITEMS_GET, { brandId: getBrandId() });
  } catch {
    cached = null;
  }
  render();
  await loadPinAuto();
}

async function loadLiveLocations() {
  try {
    const locations = await call(MSG.LIVE_LOCATIONS);
    $("live-locations").replaceChildren(...locations.filter((entry) => entry.away).map((entry) => {
      const sessionId = new URL(entry.url).searchParams.get("session");
      const button = el("button", { textContent: `Quay lại live ${sessionId} (tab ${entry.tabId})` });
      button.addEventListener("click", async () => {
        if (!window.confirm("Chỉ quay lại sau khi đã xử lý đăng nhập/xác minh của Shopee. URL cũ có thể đã hết phiên. Tiếp tục?")) return;
        button.disabled = true;
        try {
          await call(MSG.LIVE_RESTORE, { tabId: entry.tabId });
          setMsg($("live-location-msg"), "Đã mở URL live đã lưu. Kiểm tra đúng shop/phiên trước khi ghim; không tự bật lại Pin theo BE.");
        } catch (e) {
          setMsg($("live-location-msg"), e.message, "error");
        } finally { button.disabled = false; }
      });
      return button;
    }));
  } catch { /* service worker chưa sẵn sàng */ }
}
