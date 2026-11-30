import {
  AUTO_END_MAX_ATTEMPTS,
  AUTO_END_MAX_LATE_MS,
  AUTO_SCHEDULE_CACHE_MS,
  AUTO_SKIP_END_STATUSES,
  PLATFORM_SHOPEE,
  TIMEZONE,
} from "../../shared/config.js";
import { getAutoEnded, getGoLive, setAutoEnded } from "../../shared/storage.js";
import { endManualSession } from "../api/manual-session-api.js";
import { listSchedules } from "../api/schedule-api.js";
import { findTabByChatroom } from "../capture/chatroom.js";
import { endLive } from "../live/end-live.js";

// Tắt live Shopee của phiên manual mà BE đang thu, trong tab đang phát chatroom đó
// (API của trang, không được thì bấm nút). Hai lý do:
//   1. Chính: lịch Shopee của brand tới giờ kết thúc (expected_live_at + duration_minutes).
//      Tắt xong thì gọi end_manual_session để BE dừng thu và đóng báo cáo.
//   2. Lệnh từ BE: admin bấm kết thúc (End now, Dừng thu bình luận) hoặc pipeline lịch
//      kết thúc → BE đóng phiên và trả `ended_chat_room_id` trong manual_session_status.
// Mỗi chatroom chỉ tắt một lần (ghi nhớ trong storage), và không gửi lại về BE.

const scheduleCache = { key: "", at: 0, items: [] };

function todayVn() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(new Date());
}

async function todaySchedules(brandId) {
  const key = `${brandId}:${todayVn()}`;
  if (scheduleCache.key !== key || Date.now() - scheduleCache.at > AUTO_SCHEDULE_CACHE_MS) {
    const items = await listSchedules({ brandId, date: todayVn() });
    Object.assign(scheduleCache, { key, at: Date.now(), items });
  }
  return scheduleCache.items;
}

function endAtOf(schedule) {
  const liveAt = new Date(schedule.expected_live_at || schedule.scheduled_at).getTime();
  return liveAt + (schedule.duration_minutes || 0) * 60000;
}

// Lịch Shopee vừa tới giờ kết thúc (chưa quá AUTO_END_MAX_LATE_MS), hoặc null.
function dueSchedule(schedules, now) {
  return (
    schedules
      .filter((s) => String(s.platform || PLATFORM_SHOPEE).toLowerCase() === PLATFORM_SHOPEE)
      .filter((s) => !AUTO_SKIP_END_STATUSES.includes(s.status))
      .filter((s) => now >= endAtOf(s) && now - endAtOf(s) <= AUTO_END_MAX_LATE_MS)
      .sort((a, b) => endAtOf(b) - endAtOf(a))[0] || null
  );
}

function sessionIdOf(url) {
  try {
    return new URL(url).searchParams.get("session") || "";
  } catch {
    return "";
  }
}

// Tab mà extension đã tự lên live cho chatroom này (go-live.js), nếu còn mở: dự phòng khi chưa bắt
// được ChatroomID của tab đó.
async function goLiveTab(chatroomId) {
  const live = await getGoLive();
  if (!live?.startedAt || live.chatroomId !== chatroomId || !live.tabId) return null;
  const tab = await chrome.tabs.get(live.tabId).catch(() => null);
  return tab && sessionIdOf(tab.url) === String(live.sessionId) ? tab : null;
}

// Ghi nhớ chatroom đã (thử) tắt — tự động hoặc bằng nút "Kết thúc live".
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
  return Boolean(chatrooms[chatroomId]?.ended);
}

// Tắt live của `chatroomId`. → { ended, sessionId, attempts, detail } | null (đã xử lý rồi)
async function endChatroomLive(chatroomId) {
  const { chatrooms } = await getAutoEnded();
  const entry = chatrooms[chatroomId];
  if (entry?.ended || (entry?.attempts || 0) >= AUTO_END_MAX_ATTEMPTS) return null;
  const attempts = (entry?.attempts || 0) + 1;

  const tab = (await findTabByChatroom(chatroomId)) || (await goLiveTab(chatroomId));
  if (!tab) {
    // Tab đã đóng (hoặc không mở ở máy này): không còn gì để tắt.
    await markChatroomEnded(chatroomId, true, attempts);
    return { ended: true, sessionId: "", attempts, detail: "không còn tab live nào đang mở" };
  }

  const sessionId = sessionIdOf(tab.url);
  let res;
  try {
    res = await endLive({ tabId: tab.id, sessionId, frameId: 0 });
  } catch (e) {
    res = { ended: false, detail: e.message };
  }
  // Phiên chưa từng live (trang thiết lập/xem trước): đánh dấu xong để không thử lại, vì vòng
  // sau có thể rơi đúng lúc phiên vừa lên live và tắt mất.
  await markChatroomEnded(chatroomId, res.ended || Boolean(res.notLive), attempts);
  return { ended: res.ended || Boolean(res.notLive), sessionId, attempts, detail: res.detail };
}

function failed(reason, r) {
  return {
    state: "error",
    detail: `${reason}: tắt live lần ${r.attempts}/${AUTO_END_MAX_ATTEMPTS} chưa được (${r.detail})`,
  };
}

function phien(r) {
  return r.sessionId ? ` phiên ${r.sessionId}` : "";
}

// Lệnh từ BE: phiên đã bị đóng, chỉ còn tắt live.
async function endByBeRequest(brandId, status) {
  const chatroomId = status.ended_chat_room_id;
  if (!chatroomId) return null;
  const r = await endChatroomLive(chatroomId);
  if (!r) return null;
  console.log("[auto-end] be-request", { brandId, chatroomId, ...r });
  if (!r.ended) return failed("BE yêu cầu kết thúc", r);
  return { state: "ended", detail: `Đã kết thúc live${phien(r)} theo yêu cầu của BE (${r.detail})` };
}

// Tới giờ kết thúc của lịch: tắt live rồi báo BE dừng thu.
async function endBySchedule(brandId, status) {
  if (!status.active || status.api_session_active || !status.chat_room_id) return null;
  const schedule = dueSchedule(await todaySchedules(brandId), Date.now());
  if (!schedule) return null;

  const chatroomId = status.chat_room_id;
  const r = await endChatroomLive(chatroomId);
  if (!r) return null;
  console.log("[auto-end] schedule", { brandId, scheduleId: schedule.id, chatroomId, ...r });
  if (!r.ended) return failed("Tới giờ kết thúc theo lịch", r);

  const summary = await endManualSession(brandId).catch((e) => ({ error: e.message }));
  const be = summary.error ? `BE chưa dừng thu: ${summary.error}` : `BE đã dừng thu (${summary.total_comments} bình luận)`;
  return { state: "ended", detail: `Đã kết thúc live${phien(r)} theo lịch. ${be}` };
}

// → null (không có gì để tắt) | { state, detail }
// Hai vòng gọi vào đây (chatroom-auto 30s, go-live-auto 5s khi lịch đang kết thúc): dùng chung
// một lượt đang chạy để không bấm tắt cùng một live hai lần.
let ending = null;

export function maybeEndLive(brandId, status) {
  ending ??= (async () => (await endByBeRequest(brandId, status)) || (await endBySchedule(brandId, status)))().finally(
    () => {
      ending = null;
    }
  );
  return ending;
}
