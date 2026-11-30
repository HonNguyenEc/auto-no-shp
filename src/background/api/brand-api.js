import { apiRequest } from "./http-client.js";

// GET /brands/options → [{ brand_id, brand_name, is_active, is_connect_shopee }]
// Chỉ trả các brand trong phạm vi quyền của tài khoản.
export function listBrandOptions() {
  return apiRequest("/brands/options");
}
