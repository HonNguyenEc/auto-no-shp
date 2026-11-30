import { SCHEDULE_PAGE_SIZE } from "../../shared/config.js";
import { apiRequest } from "./http-client.js";

// GET /live-schedules (dạng có phân trang) — lọc theo brand và ngày VN của scheduled_at.
export async function listSchedules({ brandId, date }) {
  const page = await apiRequest("/live-schedules", {
    query: {
      page: 1,
      page_size: SCHEDULE_PAGE_SIZE,
      brand_ids: brandId,
      date_from: date,
      date_to: date,
    },
  });
  const items = page?.items || [];
  return items.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
}
