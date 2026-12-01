import { CHATROOM_WAIT_MS } from "../shared/config.js";
import { MSG } from "../shared/messages.js";
import { getAutoReport, getGoLiveReport, getPinReport, getPrefs, getSession, setPrefs } from "../shared/storage.js";
import { login, logout } from "./api/auth-api.js";
import { listBrandOptions } from "./api/brand-api.js";
import {
  attachChatroom,
  endManualSession,
  getManualStatus,
  startManualSession,
} from "./api/manual-session-api.js";
import { listSchedules } from "./api/schedule-api.js";
import { endLive, findEndLiveTarget } from "./live/end-live.js";
import { fetchLiveItems, getCachedLiveItems } from "./live/live-items.js";
import { pinLiveItem } from "./live/live-pin.js";
import { getLiveLocations, restoreLiveLocation } from "./live/live-location.js";
import { getPreparedLive, prepareLive, startLive } from "./live/go-live.js";
import { ensurePinLoop } from "./auto/pin-signal-auto.js";
import { assertNoScheduledPrepare, ensureGoLiveLoop } from "./auto/go-live-auto.js";
import { runAutoOnce } from "./auto/chatroom-auto.js";
import { markChatroomEnded } from "./auto/live-end-auto.js";
import { getTabChatroom } from "./capture/chatroom.js";
import { captureTab } from "./capture/page-capture.js";
import { clearRecordedLog, getRecordedLog, getRecorderState, setRecording } from "./capture/api-recorder.js";

function requireText(value, name) {
  const text = String(value ?? "").trim();
  if (!text) throw new Error(`Thiếu ${name}`);
  return text;
}

export const handlers = {
  [MSG.GET_STATE]: async () => {
    const session = await getSession();
    return session ? { loggedIn: true, user: session.user, backendUrl: session.backendUrl } : { loggedIn: false };
  },

  [MSG.LOGIN]: async ({ backendUrl, email, password }) => {
    const url = requireText(backendUrl, "backend");
    await setPrefs({ backendUrl: url });
    const user = await login(url, requireText(email, "email"), requireText(password, "mật khẩu"));
    return { user };
  },

  [MSG.LOGOUT]: () => logout(),

  [MSG.LIVE_FIND_END]: () => findEndLiveTarget(),

  [MSG.LIVE_END]: async ({ tabId, sessionId, frameId }) => {
    const res = await endLive({ tabId, sessionId, frameId });
    if (res.ended) await markChatroomEnded(await getTabChatroom(tabId), true, 1, sessionId);
    return res;
  },

  [MSG.LIVE_ITEMS_GET]: ({ brandId }) => getCachedLiveItems(brandId),

  [MSG.LIVE_ITEMS_FETCH]: ({ brandId }) => fetchLiveItems(requireText(brandId, "brand")),

  [MSG.LIVE_ITEM_PIN]: ({ brandId, itemId }) => pinLiveItem(itemId, { brandId: requireText(brandId, "brand") }),
  [MSG.LIVE_LOCATIONS]: () => getLiveLocations(),
  [MSG.LIVE_RESTORE]: ({ tabId }) => restoreLiveLocation(tabId),

  [MSG.PIN_AUTO_GET]: async () => ({ enabled: (await getPrefs()).autoPin, report: await getPinReport() }),

  [MSG.PIN_AUTO_SET]: async ({ enabled }) => {
    await setPrefs({ autoPin: Boolean(enabled) });
    if (enabled) ensurePinLoop(); // không chờ: vòng poll chạy nền
    return { enabled: Boolean(enabled) };
  },

  [MSG.LIST_BRANDS]: () => listBrandOptions(),

  [MSG.LIST_SCHEDULES]: ({ brandId, date }) =>
    listSchedules({ brandId: requireText(brandId, "brand"), date: requireText(date, "ngày") }),

  [MSG.CAPTURE_TAB]: ({ tabId, wait }) => captureTab(tabId, wait ? CHATROOM_WAIT_MS : 0),

  [MSG.MANUAL_STATUS]: ({ brandId }) => getManualStatus(requireText(brandId, "brand")),

  [MSG.MANUAL_START]: ({ brandId, chatRoomId }) =>
    startManualSession(requireText(brandId, "brand"), requireText(chatRoomId, "ChatroomID")),

  [MSG.MANUAL_END]: ({ brandId }) => endManualSession(requireText(brandId, "brand")),

  [MSG.CHATROOM_ATTACH]: ({ brandId, chatRoomId }) =>
    attachChatroom(requireText(brandId, "brand"), requireText(chatRoomId, "ChatroomID")),

  [MSG.AUTO_GET]: async () => ({ enabled: (await getPrefs()).autoChatroom, report: await getAutoReport() }),

  [MSG.AUTO_SET]: async ({ enabled }) => {
    await setPrefs({ autoChatroom: Boolean(enabled) });
    return { enabled: Boolean(enabled) };
  },

  [MSG.AUTO_RUN]: () => runAutoOnce(),

  [MSG.GO_LIVE_GET]: () => getPreparedLive(),

  [MSG.GO_LIVE_PREPARE]: async ({ brandId }) => {
    const brand = requireText(brandId, "brand");
    await assertNoScheduledPrepare(brand);
    return prepareLive(brand);
  },

  [MSG.GO_LIVE_START]: () => startLive(),

  [MSG.GO_LIVE_AUTO_GET]: async () => ({ enabled: (await getPrefs()).autoGoLive, report: await getGoLiveReport() }),

  [MSG.GO_LIVE_AUTO_SET]: async ({ enabled }) => {
    await setPrefs({ autoGoLive: Boolean(enabled) });
    if (enabled) ensureGoLiveLoop(); // không chờ: vòng poll chạy nền
    return { enabled: Boolean(enabled) };
  },

  [MSG.REC_GET]: () => getRecorderState(),

  [MSG.REC_SET]: ({ enabled }) => setRecording(enabled),

  [MSG.REC_LOG]: () => getRecordedLog(),

  [MSG.REC_CLEAR]: () => clearRecordedLog(),
};
