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
