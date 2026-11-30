import { apiRequest } from "./http-client.js";

// GET /brands/{brand_id}/livestream/config — thông tin lên live BE lưu cho brand:
// live_title, live_description, live_cover_image_url, live_is_test, active_item_set_id.
export function getLiveConfig(brandId) {
  return apiRequest(`/brands/${encodeURIComponent(brandId)}/livestream/config`);
}

// PUT /brands/{brand_id}/obs/stream-config — URL/key đẩy luồng cho app OBS (giữ 24h ở BE).
export function saveStreamConfig(brandId, serverUrl, streamKey) {
  return apiRequest(`/brands/${encodeURIComponent(brandId)}/obs/stream-config`, {
    method: "PUT",
    body: { server_url: serverUrl, stream_key: streamKey },
  });
}
