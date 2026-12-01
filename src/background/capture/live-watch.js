// Theo dõi request bắt đầu / kết thúc live mà trang live.shopee.vn tự gọi, kể cả khi người dùng
// bấm tay trên trang (không qua extension):
//   POST /webapi/v1/session/<id>/live  bắt đầu live
//   POST /webapi/v1/session/<id>/end   kết thúc live
// Mỗi phiên Shopee có URL/key riêng, phiên đã live hoặc đã kết thúc thì key cũ hết dùng. Nên:
//   - bắt đầu: phiên đã chuẩn bị chính là phiên này thì ghi startedAt; phiên khác thì phiên đã
//     chuẩn bị là đồ cũ → xoá.
//   - kết thúc: xoá phiên đã chuẩn bị (key đã chết), đánh dấu chatroom đã kết thúc, rồi báo BE:
//     lịch đang live thì end-now (BE đóng phiên thu bình luận, app dừng OBS), không có lịch thì
//     dừng phiên thu bình luận. Lịch đã ở `ending` (BE hoặc extension tự tắt theo giờ) thì thôi.
// HTTP 200 coi là thành công, như end-live.js / go-live.js (webRequest không đọc được body).

import {
  LIVE_END_URL_PATTERN,
  LIVE_START_URL_PATTERN,
  SCHEDULE_STATUS_ENDING,
  SCHEDULE_STATUS_LIVE,
} from "../../shared/config.js";
import { getGoLive, getPrefs, getSession, setGoLive, setGoLiveReport } from "../../shared/storage.js";
import { endManualSession, getManualStatus } from "../api/manual-session-api.js";
import { endScheduleNow, listActiveSchedules } from "../api/pipeline-api.js";
import { markChatroomEnded } from "../auto/live-end-auto.js";
import { markLiveStarted } from "../live/first-pin.js";
import { releaseLeaveGuard } from "../live/leave-guard.js";
import { getTabChatroom } from "./chatroom.js";

const HTTP_OK = 200;
const SESSION_IN_PATH_RX = /\/webapi\/v1\/session\/([^/?#]+)\/(live|end)(?:[?#]|$)/;

// → { sessionId, action: "live" | "end" } | null
function parseRequest(url) {
  const m = SESSION_IN_PATH_RX.exec(url);
  return m ? { sessionId: decodeURIComponent(m[1]), action: m[2] } : null;
}

async function onLiveStarted(tabId, sessionId) {
  // Lên live bằng bất cứ cách nào (kể cả bấm tay trên trang): pin sản phẩm đầu khi trang live tải xong.
  await markLiveStarted(tabId, sessionId).catch((e) => console.warn("[live-watch] pin sản phẩm đầu", e.message));
  const prepared = await getGoLive();
  if (!prepared?.sessionId) return;
  if (prepared.sessionId === sessionId) {
    if (!prepared.startedAt) await setGoLive({ ...prepared, startedAt: new Date().toISOString() });
    return;
  }
  // Người dùng lên live một phiên khác: phiên đã chuẩn bị không còn là phiên nháp.
  console.log("[live-watch] phiên khác lên live, bỏ phiên đã chuẩn bị", { prepared: prepared.sessionId, live: sessionId });
  await setGoLive(null);
}

// Báo BE live đã tắt. → mô tả việc đã làm
async function tellBackend(brandId, chatroomId) {
  const schedules = await listActiveSchedules(brandId);
  if (schedules.some((s) => s.status === SCHEDULE_STATUS_ENDING)) return "BE đang kết thúc lịch";
  const live = schedules.find((s) => s.status === SCHEDULE_STATUS_LIVE);
  if (live) {
    await endScheduleNow(live.id);
    return "đã kết thúc lịch trên BE (đóng phiên thu bình luận, app dừng OBS)";
  }
  const status = await getManualStatus(brandId);
  if (status.active && (!chatroomId || status.chat_room_id === chatroomId)) {
    await endManualSession(brandId);
    return "đã dừng thu bình luận trên BE";
  }
  return "BE không có lịch hay phiên nào đang chạy";
}

async function onLiveEnded(tabId, sessionId) {
  await releaseLeaveGuard(tabId).catch(console.warn); // live đã tắt: cho phép rời/đóng tab
  const prepared = await getGoLive();
  const chatroomId =
    (await getTabChatroom(tabId)) || (prepared?.sessionId === sessionId ? prepared.chatroomId : "") || "";
  if (prepared?.sessionId === sessionId) await setGoLive(null); // key của phiên này đã chết
  if (chatroomId) await markChatroomEnded(chatroomId, true, 1, sessionId); // auto-end không tắt lại live này

  const [session, prefs] = await Promise.all([getSession(), getPrefs()]);
  if (!session?.accessToken || !prefs.brandId) return;
  let detail;
  try {
    detail = await tellBackend(prefs.brandId, chatroomId);
  } catch (e) {
    detail = `chưa báo được BE: ${e.message}`;
  }
  console.log("[live-watch] live đã kết thúc", { sessionId, chatroomId, detail });
  await setGoLiveReport({ brandId: prefs.brandId, step: "Kết thúc live", ok: !detail.startsWith("chưa"), detail: `Phiên ${sessionId}: ${detail}` });
}

export function registerLiveWatch() {
  chrome.webRequest.onCompleted.addListener(
    (d) => {
      if (d.method !== "POST" || d.statusCode !== HTTP_OK) return;
      const req = parseRequest(d.url);
      if (!req) return;
      const job = req.action === "end" ? onLiveEnded(d.tabId, req.sessionId) : onLiveStarted(d.tabId, req.sessionId);
      job.catch((e) => console.warn("[live-watch]", e.message));
    },
    { urls: [LIVE_START_URL_PATTERN, LIVE_END_URL_PATTERN] }
  );
}
