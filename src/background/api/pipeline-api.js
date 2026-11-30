import { PLATFORM_SHOPEE } from "../../shared/config.js";
import { apiRequest } from "./http-client.js";

// GET /live-schedules/active — lịch Shopee đang chạy của brand, kèm các bước pipeline.
export async function listActiveSchedules(brandId) {
  const items = await apiRequest("/live-schedules/active", {
    query: { brand_id: brandId, platform: PLATFORM_SHOPEE },
  });
  return Array.isArray(items) ? items : [];
}

// POST …/tasks/<id>/complete-frontend — báo xong bước BE giao, kèm kết quả cho các bước sau.
export function completeTask(scheduleId, taskId, outputPayload) {
  return apiRequest(`/live-schedules/${encodeURIComponent(scheduleId)}/tasks/${encodeURIComponent(taskId)}/complete-frontend`, {
    method: "POST",
    body: { output_payload: outputPayload },
  });
}

// POST …/tasks/<id>/fail-frontend — báo lỗi; BE quyết định thử lại hay dừng lịch.
export function failTask(scheduleId, taskId, errorCode, errorMessage) {
  return apiRequest(`/live-schedules/${encodeURIComponent(scheduleId)}/tasks/${encodeURIComponent(taskId)}/fail-frontend`, {
    method: "POST",
    body: { error_code: errorCode, error_message: errorMessage },
  });
}

// POST /live-schedules/<id>/end-now — kết thúc lịch ngay: BE chạy các bước kết thúc (đóng phiên
// thu bình luận, app dừng OBS) như lúc tới giờ.
export function endScheduleNow(scheduleId) {
  return apiRequest(`/live-schedules/${encodeURIComponent(scheduleId)}/end-now`, { method: "POST" });
}
