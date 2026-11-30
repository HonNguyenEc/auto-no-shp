// startLive theo lịch: hỏi Shopee trước khi bấm "Bắt đầu". Lượt trước đã bấm mà phiên rời trạng thái
// nháp thì báo xong (không coi là phiên chết — chuẩn bị lại sẽ cắt sóng live đang chạy); chưa bấm
// mà phiên không còn là nháp thì báo EXTENSION_SESSION_STALE để BE quay lại bước chuẩn bị.
import assert from "node:assert/strict";
import test from "node:test";

const TAB_ID = 7;
const SESSION = "1001";
let local = {};
let session = {};
let shopeeSession = null; // phiên GET /webapi/v1/session trả về
let tabUrl = "";

globalThis.chrome = {
  storage: {
    local: {
      get: async (key) => ({ [key]: local[key] }),
      set: async (obj) => Object.assign(local, obj),
    },
    session: {
      get: async (key) => ({ [key]: session[key] }),
      set: async (obj) => Object.assign(session, obj),
      remove: async (key) => delete session[key],
    },
  },
  tabs: {
    get: async (id) => ({ id, url: tabUrl, status: "complete" }),
    update: async (id, { url }) => {
      tabUrl = url;
      return { id, url };
    },
    query: async () => [],
  },
  scripting: {
    executeScript: async () => [{ result: { status: 200, body: { err_code: 0, data: { session: shopeeSession } } } }],
  },
};

const { startLive } = await import("../src/background/live/go-live.js");

function reset({ prepared, current, url = "https://live.shopee.vn/pc/preview?session=1001" }) {
  local = { goLive: prepared };
  // ChatroomID đã bắt sẵn cho tab: getChatroomId trả ngay, không chờ.
  session = { [`chatroom:${TAB_ID}`]: "SPIM-1" };
  shopeeSession = current;
  tabUrl = url;
}

const prepared = (extra = {}) => ({ tabId: TAB_ID, sessionId: SESSION, chatroomId: "draft-room", startedAt: null, ...extra });

test("lượt trước đã bấm, Shopee trả phiên khác: coi là đã lên live, không chuẩn bị lại", async () => {
  reset({ prepared: prepared({ liveAcceptedAt: "2026-12-01T01:00:00Z" }), current: { session_id: 2002, status: 0 } });
  const r = await startLive({ expectedSessionId: SESSION });
  assert.equal(r.sessionId, SESSION);
  assert.equal(r.method, "đã bắt đầu trước đó");
  assert.ok(local.goLive.startedAt);
});

test("Shopee trả đúng phiên đang live: báo xong dù chưa ghi đã bấm", async () => {
  reset({ prepared: prepared(), current: { session_id: Number(SESSION), status: 1 } });
  const r = await startLive({ expectedSessionId: SESSION });
  assert.equal(r.method, "đã bắt đầu trước đó");
});

test("chưa bấm mà phiên không còn là nháp: EXTENSION_SESSION_STALE, bỏ phiên đã chuẩn bị", async () => {
  reset({ prepared: prepared(), current: { session_id: 2002, status: 0 } });
  await assert.rejects(startLive({ expectedSessionId: SESSION }), { code: "EXTENSION_SESSION_STALE" });
  assert.equal(local.goLive, null);
});

test("không có phiên đã chuẩn bị: EXTENSION_SESSION_STALE", async () => {
  reset({ prepared: null, current: null });
  await assert.rejects(startLive({ expectedSessionId: SESSION }), { code: "EXTENSION_SESSION_STALE" });
});

test("phiên đã chuẩn bị khác phiên lịch đang chờ: EXTENSION_SESSION_STALE", async () => {
  reset({ prepared: prepared(), current: { session_id: Number(SESSION), status: 0 } });
  await assert.rejects(startLive({ expectedSessionId: "9999" }), { code: "EXTENSION_SESSION_STALE" });
});
