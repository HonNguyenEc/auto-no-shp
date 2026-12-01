// Tự lên live theo lịch: pipeline lịch của BE giao cho extension hai bước (status waiting_fe) với
// shop không Open API mà BE bật extension_go_live:
//   1. create_session: chuẩn bị phiên nháp + bộ sản phẩm, đọc URL/key đẩy luồng trên trang và lưu
//      vào stream-config của BE. Báo xong kèm stream_config_source để app OBS biết lấy key ở đó.
//   2. start_live_session: BE chỉ giao sau khi app OBS đã đẩy luồng (connect/apply key/start stream).
//      Bấm "Bắt đầu" trên trang xem trước, báo xong kèm chat_room_id để BE bắt đầu thu bình luận.
// Tắt live lúc hết giờ đi đường cũ (live-end-auto.js: ended_chat_room_id hoặc giờ kết thúc lịch).
//
// Vòng poll chạy trong service worker khi đã đăng nhập, đã chọn brand và bật "Tự lên live theo lịch";
// mỗi vòng gọi API nên service worker không bị tắt. Alarm 30s khởi động lại vòng nếu Chrome vẫn tắt.

import {
  GO_LIVE_ALARM,
  GO_LIVE_END_CHECK_MS,
  GO_LIVE_ERR_PREPARE,
  GO_LIVE_ERR_START,
  GO_LIVE_ERROR_BACKOFF_MS,
  GO_LIVE_ERROR_MAX_CHARS,
  GO_LIVE_POLL_MS,
  GO_LIVE_TASK_COOLDOWN_MS,
  GO_LIVE_TASK_PREPARE,
  GO_LIVE_TASK_START,
  LIVE_SHARE_URL,
  STREAM_CONFIG_SOURCE_OBS,
  SCHEDULE_STATUS_ENDING,
  TASK_STATUS_DONE,
  TASK_STATUS_WAITING_FE,
} from "../../shared/config.js";
import { getGoLive, getPrefs, getSession, setGoLive, setGoLiveReport } from "../../shared/storage.js";
import { getManualStatus } from "../api/manual-session-api.js";
import { completeTask, failTask, listActiveSchedules } from "../api/pipeline-api.js";
import { claimScheduleNotice } from "../live/first-pin.js";
import { prepareLive, startLive } from "../live/go-live.js";
import { isEndedChatroom, maybeEndLive } from "./live-end-auto.js";

const STEPS = [GO_LIVE_TASK_PREPARE, GO_LIVE_TASK_START];
const STEP_LABEL = { [GO_LIVE_TASK_PREPARE]: "Chuẩn bị phiên", [GO_LIVE_TASK_START]: "Bắt đầu live" };

let running = false;
// `${taskId}:${attempt}` → lúc lỗi: lượt đó đã báo fail, chờ BE giao lượt mới.
const failedAt = new Map();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// → brandId nếu nên poll, không thì "".
async function pollTarget() {
  const [session, prefs] = await Promise.all([getSession(), getPrefs()]);
  if (!session?.accessToken || !prefs.autoGoLive || !prefs.brandId) return "";
  return prefs.brandId;
}

// Bước đang chờ extension, theo thứ tự của pipeline. → { schedule, task } | null
function waitingStep(schedules) {
  for (const schedule of schedules) {
    const tasks = [...(schedule.tasks || [])].sort((a, b) => a.position - b.position);
    const task = tasks.find((t) => t.status === TASK_STATUS_WAITING_FE && STEPS.includes(t.task_type));
    if (task) return { schedule, task };
  }
  return null;
}

const taskKey = (task) => `${task.id}:${task.attempt}`;

function coolingDown(task) {
  const at = failedAt.get(taskKey(task));
  if (!at) return false;
  if (Date.now() - at < GO_LIVE_TASK_COOLDOWN_MS) return true;
  failedAt.delete(taskKey(task));
  return false;
}

async function runPrepare(brandId) {
  const r = await prepareLive(brandId, { requireStreamConfig: true });
  return {
    output: {
      stream_config_source: STREAM_CONFIG_SOURCE_OBS,
      shopee_session_id: r.sessionId,
      chat_room_id: r.chatroomId,
    },
    detail: `Phiên ${r.sessionId} đã chuẩn bị (thông tin phiên: ${r.sessionInfo}), URL/key đã gửi BE`,
  };
}

// Báo xong bước này là tín hiệu "lên live thành công" để BE gửi noti: share_url là link người xem
// mở được, gửi kèm vì lịch của extension không giữ Shopee session id (BE không tự dựng được link).
async function runStart(task) {
  const payload = { ...(task.input_payload || {}), ...(task.output_payload || {}) };
  const expectedSessionId = String(payload.shopee_session_id || "");
  // Noti của phiên lịch đi qua complete-frontend: giữ phiên trước khi bấm để first-pin.js không báo trùng.
  await claimScheduleNotice(expectedSessionId || (await getGoLive())?.sessionId);
  const r = await startLive({ expectedSessionId });
  const pin = r.pin || {}; // go-live.js đã pin sản phẩm đầu khi lên live
  const pinned = pin.itemId ? `, đã pin ${pin.name || pin.itemId}` : `, chưa pin được: ${pin.error}`;
  return {
    output: {
      live_started: true,
      shopee_session_id: r.sessionId,
      chat_room_id: r.chatroomId,
      share_url: LIVE_SHARE_URL(r.sessionId),
      pinned_item_id: pin.itemId || "",
      ...(pin.error ? { pin_error: String(pin.error).slice(0, GO_LIVE_ERROR_MAX_CHARS) } : {}),
    },
    detail: `Đã lên live phiên ${r.sessionId} (${r.method})${pinned}`,
  };
}

async function handleStep(brandId, { schedule, task }) {
  const step = STEP_LABEL[task.task_type];
  console.log("[go-live-auto] nhận bước", { brandId, scheduleId: schedule.id, task: task.task_type, attempt: task.attempt });
  await setGoLiveReport({ brandId, step, ok: true, detail: "Đang làm…" });
  let result;
  try {
    result = task.task_type === GO_LIVE_TASK_PREPARE ? await runPrepare(brandId) : await runStart(task);
  } catch (e) {
    if (e.status === 401) throw e; // phiên đăng nhập hết hạn: vòng sau tự dừng
    failedAt.set(taskKey(task), Date.now());
    // Mã riêng (go-live.js: codedError) để BE quay lại bước trước hoặc báo người xử lý ngay.
    const code = e.code || (task.task_type === GO_LIVE_TASK_PREPARE ? GO_LIVE_ERR_PREPARE : GO_LIVE_ERR_START);
    console.warn("[go-live-auto] lỗi", { task: task.task_type, code, error: e.message });
    await setGoLiveReport({ brandId, step, ok: false, detail: e.message });
    await failTask(schedule.id, task.id, code, String(e.message).slice(0, GO_LIVE_ERROR_MAX_CHARS));
    return;
  }
  // Nhớ lịch của live vừa bật: lịch chuyển sang ending / kết thúc là tín hiệu tắt live
  // (live-end-auto.js), kể cả khi BE không gửi ended_chat_room_id.
  if (task.task_type === GO_LIVE_TASK_START) await setGoLive({ ...(await getGoLive()), scheduleId: schedule.id });
  // Báo về BE hỏng thì lượt sau làm lại: chuẩn bị chạy lại được, bắt đầu thì nhận "đã bắt đầu".
  await completeTask(schedule.id, task.id, result.output);
  console.log("[go-live-auto] xong", { task: task.task_type, ...result.output });
  await setGoLiveReport({ brandId, step, ok: true, detail: result.detail });
}

// Bấm "Chuẩn bị" bằng tay giữa lúc lịch đã chuẩn bị phiên mà chưa lên live thì phiên tay đè lên
// phiên của lịch (key OBS đang đẩy chết). Chặn lại, kể cả khi máy này tắt tự lên live.
export async function assertNoScheduledPrepare(brandId) {
  for (const schedule of await listActiveSchedules(brandId)) {
    const tasks = schedule.tasks || [];
    const done = (type) => tasks.some((t) => t.task_type === type && t.status === TASK_STATUS_DONE);
    if (done(GO_LIVE_TASK_PREPARE) && !done(GO_LIVE_TASK_START)) {
      throw new Error(`Lịch ${schedule.id} đang tự lên live (đã chuẩn bị phiên, chờ OBS/Bắt đầu): không chuẩn bị tay lúc này.`);
    }
  }
}

// Live do extension bật (go-live.js) mà chưa tắt: cần theo dõi lệnh tắt của BE.
async function hasLiveToEnd(brandId) {
  const live = await getGoLive();
  if (!live?.startedAt || live.brandId !== brandId || !live.chatroomId) return false;
  return !(await isEndedChatroom(live.chatroomId, null, live.sessionId));
}

// Tắt live Shopee khi BE ghi ended_chat_room_id (lịch kết thúc, End now, dừng thu bình luận).
// Trước đây chỉ hỏi khi bắt gặp lịch ở `ending`, nhưng với luồng extension trạng thái đó chỉ kéo
// dài vài giây (app dừng OBS xong là lịch `completed`, danh sách lịch còn qua cache), nên hay bị lỡ
// và live chạy tiếp nếu vòng chatroom 30s đang tắt. Giờ hỏi thêm mỗi GO_LIVE_END_CHECK_MS trong
// suốt lúc live do extension bật còn chạy.
let lastEndCheck = 0;
async function endIfRequested(brandId, schedules) {
  const ending = schedules.some((s) => s.status === SCHEDULE_STATUS_ENDING);
  if (!ending) {
    if (Date.now() - lastEndCheck < GO_LIVE_END_CHECK_MS) return;
    if (!(await hasLiveToEnd(brandId))) return;
  }
  lastEndCheck = Date.now();
  const ended = await maybeEndLive(brandId, await getManualStatus(brandId));
  if (ended) {
    console.log("[go-live-auto] kết thúc live", ended);
    await setGoLiveReport({ brandId, step: "Kết thúc live", ok: ended.state === "ended", detail: ended.detail });
  }
}

// → số ms chờ trước vòng sau.
async function tick(brandId) {
  try {
    const schedules = await listActiveSchedules(brandId);
    const found = waitingStep(schedules);
    if (found && !coolingDown(found.task)) await handleStep(brandId, found);
    await endIfRequested(brandId, schedules);
    return GO_LIVE_POLL_MS;
  } catch (e) {
    console.warn("[go-live-auto] vòng poll lỗi:", e.message);
    return GO_LIVE_ERROR_BACKOFF_MS;
  }
}

export async function ensureGoLiveLoop() {
  if (running) return;
  running = true;
  try {
    for (let brandId = await pollTarget(); brandId; brandId = await pollTarget()) {
      await sleep(await tick(brandId));
    }
  } finally {
    running = false;
  }
}

export function registerGoLiveAuto() {
  chrome.alarms.create(GO_LIVE_ALARM, { periodInMinutes: 0.5 });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === GO_LIVE_ALARM) ensureGoLiveLoop();
  });
  ensureGoLiveLoop();
}
