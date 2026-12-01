import { ERR_AUTH_EXPIRED, MSG } from "../shared/messages.js";
import { registerChatroomAuto } from "./auto/chatroom-auto.js";
import { registerGoLiveAuto } from "./auto/go-live-auto.js";
import { registerLiveEndWatch } from "./auto/live-end-auto.js";
import { registerPinSignalAuto } from "./auto/pin-signal-auto.js";
import { registerApiRecorder } from "./capture/api-recorder.js";
import { registerChatroomCapture } from "./capture/chatroom.js";
import { registerClientInfoCapture } from "./capture/client-info.js";
import { registerDebuggerSession } from "./capture/debugger-session.js";
import { registerLiveWatch } from "./capture/live-watch.js";
import { handlers } from "./handlers.js";
import { registerFirstPin } from "./live/first-pin.js";
import { registerLeaveGuard } from "./live/leave-guard.js";
import { registerLiveLocations } from "./live/live-location.js";

registerDebuggerSession();
registerChatroomCapture();
registerLiveLocations();
registerClientInfoCapture();
registerLiveWatch();
registerChatroomAuto();
registerPinSignalAuto();
registerGoLiveAuto();
registerLiveEndWatch();
registerApiRecorder();
registerLeaveGuard();
registerFirstPin();

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handler = handlers[msg?.type];
  if (!handler) return false;

  Promise.resolve()
    .then(() => handler(msg))
    .then((data) => sendResponse({ ok: true, data }))
    .catch((e) => {
      console.error(`[${msg.type}]`, e);
      // 401 ở login là sai mật khẩu; ở các API khác là phiên đã hết hạn.
      const code = e.status === 401 && msg.type !== MSG.LOGIN ? ERR_AUTH_EXPIRED : undefined;
      sendResponse({ ok: false, error: e.message, code });
    });
  return true; // trả lời bất đồng bộ
});
