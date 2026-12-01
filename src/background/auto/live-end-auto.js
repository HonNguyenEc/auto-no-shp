import {
  AUTO_END_MAX_ATTEMPTS,
  AUTO_END_MAX_LATE_MS,
  AUTO_SCHEDULE_CACHE_MS,
  AUTO_SKIP_END_STATUSES,
  GO_LIVE_END_CHECK_MS,
  LIVE_END_WATCH_ALARM,
  LIVE_ORIGIN,
  LIVE_PAGE_URL,
  LIVE_SESSION_PATH,
  LIVE_STATUS_DRAFT,
  LIVE_STATUS_LIVE,
  LIVE_TAB_PATTERN,
  PLATFORM_SHOPEE,
  SCHEDULE_STATUS_ENDING,
  TIMEZONE,
} from "../../shared/config.js";
import {
  getAutoEnded,
  getGoLive,
  getPrefs,
  getSession,
  setAutoEnded,
  setAutoReport,
  setGoLive,
  setGoLiveReport,
} from "../../shared/storage.js";
import { listActiveSchedules } from "../api/pipeline-api.js";
import { endManualSession, getManualStatus } from "../api/manual-session-api.js";
import { listSchedules } from "../api/schedule-api.js";
import { findTabByChatroom } from "../capture/chatroom.js";
import { endLive, findEndLiveTarget } from "../live/end-live.js";
import { liveUrl } from "../live/live-location.js";
import { callLivePage, shopeeOk } from "../live/page-api.js";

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const onLiveOrigin = (tab) => Boolean(tab?.url?.startsWith(`${LIVE_ORIGIN}/`));

// Phiên Shopee hiện tại của tài khoản trong tab (GET /webapi/v1/session, gọi trong trang):
// { session_id, chatroom_id, status } | null.
async function shopeeSessionIn(tabId) {
  const res = await callLivePage(tabId, LIVE_SESSION_PATH).catch(() => null);
  return res && shopeeOk(res) ? res.body?.data?.session || null : null;
}

async function waitTabLoaded(tabId, timeoutMs) {
  for (let t = 0; t < timeoutMs; t += 500) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return null;
    if (tab.status === "complete" && onLiveOrigin(tab)) return tab;
    await sleep(500);
  }
  return null;
}

// Tab để tắt live của `chatroomId`.
// → { tab, sessionId, status?, startTime?, frameId? } | { tab: null, answered }
// Hỏi thẳng Shopee trong mọi tab live.shopee.vn: phiên hiện tại có đúng chatroom này không (không dựa
// vào ChatroomID đã bắt của tab, vốn có thể chưa bắt được hoặc tab vừa bị đẩy sang trang lỗi).
// `answered`: có tab nào Shopee trả lời được không (để biết có nên đi luồng nút "Kết thúc live").
async function findEndTarget(chatroomId) {
  const live = await getGoLive();
  const ours = live?.tabId && live.chatroomId === chatroomId ? await chrome.tabs.get(live.tabId).catch(() => null) : null;
  const byChatroom = await findTabByChatroom(chatroomId);
  const tabs = [byChatroom, ours, ...(await chrome.tabs.query({ url: LIVE_TAB_PATTERN }))].filter(Boolean);

  let answered = false;
  const seen = new Set();
  for (const tab of tabs) {
    if (seen.has(tab.id) || !onLiveOrigin(tab)) continue;
    seen.add(tab.id);
    const session = await shopeeSessionIn(tab.id);
    if (!session) continue;
    answered = true;
    if (String(session.chatroom_id) === chatroomId) {
      return {
        tab,
        sessionId: String(session.session_id),
        status: session.status,
        startTime: Number(session.start_time) || 0,
      };
    }
  }
  // Không hỏi được Shopee: dùng tab đã bắt được đúng chatroom, đang ở trang live.
  if (byChatroom && sessionIdOf(byChatroom.url)) return { tab: byChatroom, sessionId: sessionIdOf(byChatroom.url) };

  // Tab extension đã lên live bị đẩy khỏi live.shopee.vn (vd. trang lỗi chống crawl): đưa về trang live
  // rồi tắt ở đó.
  if (ours && !onLiveOrigin(ours) && live.sessionId) {
    await chrome.tabs.update(ours.id, { url: LIVE_PAGE_URL(live.sessionId) });
    const tab = await waitTabLoaded(ours.id, 30000);
    if (tab) return { tab, sessionId: String(live.sessionId) };
  }
  return { tab: null, answered };
}

// Không đọc được phiên qua API ở tab nào: đi đúng luồng nút "Kết thúc live" của popup (tab trang
// live đang mở, ưu tiên tab đang xem; tắt bằng API của trang, không được thì bấm nút "Kết thúc").
async function buttonFlowTarget() {
  const t = await findEndLiveTarget().catch(() => null);
  return t ? { tab: { id: t.tabId }, sessionId: t.sessionId, frameId: t.frameId } : null;
}

// Shopee dùng lại MỘT chatroom cho mọi phiên live của cùng tài khoản (chatroom theo phòng, không theo
// phiên). Nên "chatroom đã kết thúc" phải gắn với phiên Shopee: ghi kèm sessionId.
// Ghi nhớ đã (thử) tắt — tự động hoặc bằng nút "Kết thúc live".
export async function markChatroomEnded(chatroomId, ended = true, attempts = 1, sessionId = "") {
  if (!chatroomId) return;
  const done = await getAutoEnded();
  done.chatrooms[chatroomId] = { at: Date.now(), ended, attempts, sessionId: String(sessionId || "") };
  await setAutoEnded(done);
}

const LOCAL_END_FRESH_MS = 10 * 60000; // bản ghi cũ không có sessionId: chỉ tin trong 10 phút

// Chatroom của live `sessionId` đã kết thúc chưa. Bản ghi của phiên khác (live cũ cùng chatroom) không
// tính: trước đây tính theo chatroom nên live mới cùng chatroom bị coi là đã kết thúc — không tắt
// được, cũng không gửi chatroom về BE.
export async function isEndedChatroom(chatroomId, status, sessionId = "") {
  if (!chatroomId) return false;
  if (status?.ended_chat_room_id === chatroomId) return true;
  const { chatrooms } = await getAutoEnded();
  const entry = chatrooms[chatroomId];
  if (!entry?.ended) return false;
  if (entry.sessionId && sessionId) return entry.sessionId === String(sessionId);
  return Date.now() - entry.at < LOCAL_END_FRESH_MS;
}

// Mỗi lệnh tắt của BE là một tín hiệu riêng: chatroom + lúc BE ra lệnh (ended_at). BE cũ chưa gửi
// ended_at thì lấy lúc extension thấy tín hiệu lần đầu.
function signalKeyOf(status) {
  return `signal:${status.ended_chat_room_id}@${status.ended_at || "?"}`;
}

// Thực hiện lệnh tắt của BE đúng một lần (thử lại tối đa AUTO_END_MAX_ATTEMPTS nếu chưa tắt được).
// → { ended, skipped?, sessionId, attempts, detail } | null (lệnh này đã xử lý rồi)
async function endChatroomLive(status) {
  const chatroomId = status.ended_chat_room_id;
  const key = signalKeyOf(status);
  const store = await getAutoEnded();
  const entry = store.chatrooms[key];
  if (entry?.ended || (entry?.attempts || 0) >= AUTO_END_MAX_ATTEMPTS) return null;
  const attempts = (entry?.attempts || 0) + 1;
  const endedAt = Date.parse(status.ended_at || "") || entry?.firstSeen || Date.now();
  const save = async (ended, sessionId = "") => {
    const fresh = await getAutoEnded();
    fresh.chatrooms[key] = { at: Date.now(), ended, attempts, firstSeen: entry?.firstSeen || endedAt, sessionId };
    await setAutoEnded(fresh);
  };

  let target = await findEndTarget(chatroomId);
  if (!target.tab && !target.answered) target = (await buttonFlowTarget()) || target;
  if (!target.tab) {
    // Không thấy tab nào đang phát chatroom này: thử lại ở các vòng sau, hết lượt mới thôi.
    const giveUp = attempts >= AUTO_END_MAX_ATTEMPTS;
    await save(giveUp);
    return { ended: giveUp, sessionId: "", attempts, detail: "không thấy tab live.shopee.vn nào đang phát chatroom này" };
  }
  const { tab, sessionId } = target;
  // Live hiện tại bắt đầu SAU lệnh tắt: là live mới cùng chatroom, lệnh không dành cho nó.
  if (target.startTime && target.startTime > endedAt + 5000) {
    await save(true, sessionId);
    return { ended: true, skipped: true, sessionId, attempts, detail: "live hiện tại bắt đầu sau lệnh tắt, không tắt" };
  }
  // Shopee báo phiên đã kết thúc rồi (tắt ở chỗ khác): không còn gì để tắt.
  if (target.status !== undefined && target.status !== LIVE_STATUS_LIVE && target.status !== LIVE_STATUS_DRAFT) {
    await save(true, sessionId);
    return { ended: true, sessionId, attempts, detail: `Shopee báo phiên đã kết thúc (status ${target.status})` };
  }

  // Cùng luồng với nút "Kết thúc live" trên popup: API của trang, không được thì bấm nút "Kết thúc".
  let res;
  try {
    res = await endLive({ tabId: tab.id, sessionId, frameId: target.frameId ?? 0 });
  } catch (e) {
    res = { ended: false, detail: e.message };
  }
  // Phiên chưa từng live (trang thiết lập/xem trước): đánh dấu xong để không thử lại, vì vòng
  // sau có thể rơi đúng lúc phiên vừa lên live và tắt mất.
  const ended = res.ended || Boolean(res.notLive);
  await save(ended, sessionId);
  if (res.ended) await markChatroomEnded(chatroomId, true, attempts, sessionId);
  return { ended, sessionId, attempts, detail: res.detail };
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
  const r = await endChatroomLive(status);
  if (!r) return null;
  console.log("[auto-end] be-request", { brandId, chatroomId, endedAt: status.ended_at, ...r });
  if (r.skipped) return { state: "idle", detail: `Lệnh tắt của BE cho ${chatroomId} là của live trước (${r.detail})` };
  if (!r.ended) return failed("BE yêu cầu kết thúc", r);
  return { state: "ended", detail: `Đã kết thúc live${phien(r)} theo yêu cầu của BE (${r.detail})` };
}

// Tới giờ kết thúc của lịch: tắt live rồi báo BE dừng thu.
async function endBySchedule(brandId, status) {
  if (!status.active || status.api_session_active || !status.chat_room_id) return null;
  const schedule = dueSchedule(await todaySchedules(brandId), Date.now());
  if (!schedule) return null;

  const chatroomId = status.chat_room_id;
  // Tới giờ kết thúc lịch: coi như một lệnh tắt chatroom này, ra lúc lịch kết thúc.
  const r = await endChatroomLive({
    ended_chat_room_id: chatroomId,
    ended_at: new Date(endAtOf(schedule)).toISOString(),
  });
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

function once(job) {
  ending ??= job().finally(() => {
    ending = null;
  });
  return ending;
}

export function maybeEndLive(brandId, status) {
  return once(async () => (await endByBeRequest(brandId, status)) || (await endBySchedule(brandId, status)));
}

// ------------------------------------------------------------ canh lệnh tắt của BE
// Lệnh tắt của BE (ended_chat_room_id) trước chỉ được xem trong vòng chatroom (cần bật "Tự gửi
// ChatroomID") hoặc vòng lên live theo lịch (cần bật "Tự lên live" và live do lịch bật). Tắt các
// tuỳ chọn đó, hay live bật bằng tay, là BE đã kết thúc mà live Shopee vẫn chạy. Vòng này luôn chạy
// khi đã đăng nhập, đã chọn brand và có tab trang live đang mở: thấy lệnh là tắt luôn.

let watching = false;

async function watchTarget() {
  const [session, prefs, tabs, live] = await Promise.all([
    getSession(),
    getPrefs(),
    chrome.tabs.query({ url: LIVE_TAB_PATTERN }),
    getGoLive(),
  ]);
  if (!session?.accessToken || !prefs.brandId) return "";
  const liveTabOpen = tabs.some((t) => liveUrl(t.url));
  return liveTabOpen || live?.startedAt ? prefs.brandId : "";
}

// Lịch của live extension đã bật (go-live-auto lưu scheduleId). Live bật trước bản này thì tìm lịch
// có bước "Bắt đầu live" báo đúng phiên Shopee đó. → id | ""
function scheduleOfLive(live, schedules) {
  if (live.scheduleId) return live.scheduleId;
  const match = schedules.find((s) =>
    (s.tasks || []).some((t) => String(t.output_payload?.shopee_session_id || "") === String(live.sessionId))
  );
  return match?.id || "";
}

// Tín hiệu thứ hai, không cần ended_chat_room_id: live extension bật theo lịch mà lịch đó đã sang
// "ending" hoặc không còn trong danh sách lịch đang chạy (completed/failed/cancelled) → tắt live.
// Trước đây chỉ dựa vào ended_chat_room_id, mà BE không phải lúc nào cũng gửi (vd. bước kết thúc
// không có chatroom trong payload, hoặc worker đã tự đóng phiên thu bình luận) → app báo tắt mà live
// Shopee vẫn chạy.
async function endByScheduleState(brandId) {
  const live = await getGoLive();
  if (!live?.startedAt || live.brandId !== brandId || !live.chatroomId || !live.sessionId) return null;
  const schedules = await listActiveSchedules(brandId);
  const scheduleId = scheduleOfLive(live, schedules);
  if (!scheduleId) return null;
  if (!live.scheduleId) await setGoLive({ ...live, scheduleId });
  const schedule = schedules.find((s) => s.id === scheduleId);
  if (schedule && schedule.status !== SCHEDULE_STATUS_ENDING) return null; // lịch còn chạy
  const why = schedule ? "lịch đang kết thúc" : "lịch đã kết thúc";
  // Một lệnh tắt cho mỗi lịch: khoá theo lịch, không theo giờ.
  const r = await endChatroomLive({ ended_chat_room_id: live.chatroomId, ended_at: `schedule:${scheduleId}` });
  if (!r) return null;
  console.log("[auto-end] schedule-state", { brandId, scheduleId, why, ...r });
  if (r.skipped) return { state: "idle", detail: `Lịch ${scheduleId} ${why}, nhưng live hiện tại là live mới (${r.detail})` };
  if (!r.ended) return failed(`Lịch ${why}`, r);
  return { state: "ended", detail: `Đã kết thúc live${phien(r)} vì ${why} (${r.detail})` };
}

async function watchTick(brandId) {
  try {
    const status = await getManualStatus(brandId);
    const byBe = status.ended_chat_room_id ? await once(() => endByBeRequest(brandId, status)) : null;
    const ended = byBe || (await once(() => endByScheduleState(brandId)));
    if (ended) {
      await setAutoReport({ brandId, state: ended.state, detail: ended.detail });
      await setGoLiveReport({ brandId, step: "Kết thúc live", ok: ended.state !== "error", detail: ended.detail });
    }
  } catch (e) {
    console.warn("[auto-end] canh lệnh tắt lỗi:", e.message);
  }
}

export async function ensureLiveEndWatch() {
  if (watching) return;
  watching = true;
  try {
    for (let brandId = await watchTarget(); brandId; brandId = await watchTarget()) {
      await watchTick(brandId);
      await sleep(GO_LIVE_END_CHECK_MS);
    }
  } finally {
    watching = false;
  }
}

export function registerLiveEndWatch() {
  chrome.alarms.create(LIVE_END_WATCH_ALARM, { periodInMinutes: 0.5 });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === LIVE_END_WATCH_ALARM) ensureLiveEndWatch();
  });
  chrome.tabs.onUpdated.addListener((_tabId, info, tab) => {
    if (info.status === "complete" && liveUrl(tab.url || "")) ensureLiveEndWatch();
  });
  ensureLiveEndWatch();
}
