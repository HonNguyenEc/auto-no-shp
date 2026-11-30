import { ERR_AUTH_EXPIRED, MSG } from "../shared/messages.js";
import { registerChatroomAuto } from "./auto/chatroom-auto.js";
import { registerPinSignalAuto } from "./auto/pin-signal-auto.js";
import { registerChatroomCapture } from "./capture/chatroom.js";
import { handlers } from "./handlers.js";

registerChatroomCapture();
registerChatroomAuto();
registerPinSignalAuto();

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
