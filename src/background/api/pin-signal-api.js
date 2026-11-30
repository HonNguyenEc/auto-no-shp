import { apiRequest } from "./http-client.js";

// GET /brands/{brand_id}/livestream/pin-signal — đọc và xoá tín hiệu pin đang chờ.
// → { item_id, chat_room_id, created_at } | null (204: không có tín hiệu)
export async function consumePinSignal(brandId) {
  const data = await apiRequest(`/brands/${encodeURIComponent(brandId)}/livestream/pin-signal`);
  return data && typeof data === "object" ? data : null;
}
