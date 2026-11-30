import { AUTO_END_MAX_ATTEMPTS } from "../../shared/config.js";
import { getAutoEnded, setAutoEnded } from "../../shared/storage.js";
import { findTabByChatroom } from "../capture/chatroom.js";
import { endLive } from "../live/end-live.js";

// BE quyết định lúc kết thúc live: admin bấm kết thúc (end-now trên lịch, dừng thu
// bình luận) hoặc lịch tới giờ kết thúc → BE đóng phiên manual và trả
// `ended_chat_room_id` trong manual_session_status. Extension kết thúc live Shopee
// trong tab đang phát chatroom đó (API của trang, không được thì bấm nút) và không
// gửi chatroom đó về BE nữa.

function sessionIdOf(url) {
  try {
    return new URL(url).searchParams.get("session") || "";
  } catch {
    return "";
  }
}

// Ghi nhớ chatroom đã kết thúc (tự động hoặc bằng nút "Kết thúc live").
export async function markChatroomEnded(chatroomId, ended = true, attempts = 1) {
  if (!chatroomId) return;
  const done = await getAutoEnded();
  done.chatrooms[chatroomId] = { at: Date.now(), ended, attempts };
  await setAutoEnded(done);
}

export async function isEndedChatroom(chatroomId, status) {
  if (!chatroomId) return false;
  if (status?.ended_chat_room_id === chatroomId) return true;
  const { chatrooms } = await getAutoEnded();
  return Boolean(chatrooms[chatroomId]);
}

// → null (BE không yêu cầu kết thúc / đã xử lý) | { state, detail }
export async function maybeEndLive(brandId, status) {
  const chatroomId = status.ended_chat_room_id;
  if (!chatroomId) return null;

  const { chatrooms } = await getAutoEnded();
  const entry = chatrooms[chatroomId];
  if (entry?.ended || (entry?.attempts || 0) >= AUTO_END_MAX_ATTEMPTS) return null;
  const attempts = (entry?.attempts || 0) + 1;

  const tab = await findTabByChatroom(chatroomId);
  if (!tab) {
    // Tab đã đóng (hoặc chưa từng mở ở máy này): không còn gì để tắt.
    await markChatroomEnded(chatroomId, true, attempts);
    return { state: "ended", detail: `BE đã kết thúc ${chatroomId}; không có tab live nào đang mở` };
  }

  const sessionId = sessionIdOf(tab.url);
  let res;
  try {
    res = await endLive({ tabId: tab.id, sessionId, frameId: 0 });
  } catch (e) {
    res = { ended: false, detail: e.message };
  }
  console.log("[auto-end]", { brandId, chatroomId, sessionId, attempts, ...res });
  await markChatroomEnded(chatroomId, res.ended, attempts);

  if (!res.ended) {
    return {
      state: "error",
      detail: `BE yêu cầu kết thúc live, lần ${attempts}/${AUTO_END_MAX_ATTEMPTS} chưa được: ${res.detail}`,
    };
  }
  return { state: "ended", detail: `Đã kết thúc live${sessionId ? ` phiên ${sessionId}` : ""} theo yêu cầu của BE` };
}
