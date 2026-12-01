import { apiRequest } from "./http-client.js";

const base = (brandId) => `/brands/${encodeURIComponent(brandId)}/livestream`;

// → { brand_id, chat_room_id, session_status, active, worker_alive, polling, last_polled_at,
//     session_id, prefer_chatroom_comments, api_session_active }
export function getManualStatus(brandId) {
  return apiRequest(`${base(brandId)}/manual_session_status`);
}

// BE bắt đầu thu bình luận qua chatroom public. Phiên manual đang chạy của brand
// (nếu có) sẽ bị kết thúc và thay bằng phiên mới.
// → { brand_id, session_id, chat_room_id, status }
export function startManualSession(brandId, chatRoomId) {
  return apiRequest(`${base(brandId)}/start_manual_session`, {
    method: "POST",
    body: { chat_room_id: chatRoomId },
  });
}

// → { brand_id, session_id, total_comments }
export function endManualSession(brandId) {
  return apiRequest(`${base(brandId)}/end_manual_session`, { method: "POST" });
}

// Brand bật prefer_chatroom_comments: gắn chatroom vào phiên API đang live (BE đọc bình luận
// qua chatroom, pin/trả lời vẫn qua API); chưa có phiên API thì BE mở phiên manual.
// → { brand_id, session_id, chat_room_id, mode: "api_session" | "manual" | "unchanged", prefer_chatroom_comments }
export function attachChatroom(brandId, chatRoomId) {
  return apiRequest(`${base(brandId)}/attach_chatroom`, {
    method: "POST",
    body: { chat_room_id: chatRoomId },
  });
}

// Live bấm tay (popup hoặc trang Shopee) đã lên sóng và đã pin sản phẩm đầu: BE gửi noti "lên live
// thành công" kèm link share. Live theo lịch báo qua complete-frontend, không gọi API này.
// body: { shopee_session_id, chat_room_id, share_url, pinned_item_id, pinned_item_name, pin_error }
// → { brand_id, shopee_session_id, share_url }
export function reportLiveStarted(brandId, body) {
  return apiRequest(`${base(brandId)}/extension_live_started`, { method: "POST", body });
}
