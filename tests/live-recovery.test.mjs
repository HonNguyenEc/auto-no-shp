import assert from "node:assert/strict";
import test from "node:test";
import { armLiveRecovery, recoverLiveLocation } from "../src/background/live/live-location.js";

const target = "https://live.shopee.vn/pc/live?session=44708673";
let saved, tab, updates, text, afterScript;
function reset() {
  saved = {};
  tab = { id: 7, url: "https://live.shopee.vn/error", status: "complete" };
  updates = [];
  text = "Page Unavailable\nSorry, something went wrong. Please go back and try again";
  afterScript = null;
  globalThis.chrome = {
    storage: { session: {
      get: async (key) => ({ [key]: saved[key] }),
      set: async (value) => Object.assign(saved, value),
      remove: async (key) => { delete saved[key]; },
    } },
    tabs: {
      get: async () => ({ ...tab }),
      update: async (id, value) => { updates.push({ id, ...value }); tab.url = value.url; },
    },
    scripting: { executeScript: async ({ func }) => {
      globalThis.document = { body: { innerText: text } };
      const result = func();
      afterScript?.();
      return [{ result }];
    } },
  };
}

test("chỉ phục hồi sau thành công, đúng phiên và không chiếm focus", async () => {
  reset();
  await recoverLiveLocation(7);
  assert.equal(updates.length, 0);
  await armLiveRecovery(7, target);
  await recoverLiveLocation(7);
  assert.deepEqual(updates, [{ id: 7, url: target }]);
  assert.equal(saved["lastLiveUrl:7"], target);
});

test("giới hạn hai lần và hết hạn không tự điều hướng", async () => {
  reset();
  await armLiveRecovery(7, target);
  for (let i = 0; i < 4; i++) await recoverLiveLocation(7);
  assert.equal(updates.length, 2);
  await armLiveRecovery(7, target);
  saved["liveRecovery:7"].expiresAt = Date.now() - 1;
  await recoverLiveLocation(7);
  assert.equal(updates.length, 2);
});

test("không kéo khỏi đăng nhập, xác minh, host khác hoặc phiên live khác", async () => {
  for (const url of ["https://shopee.vn/buyer/login", "https://live.shopee.vn/verify", "https://other.test/error", "https://live.shopee.vn/pc/live?session=999"]) {
    reset();
    await armLiveRecovery(7, target);
    tab.url = url;
    await recoverLiveLocation(7);
    assert.equal(updates.length, 0, url);
  }
});

test("trang bình thường hoặc đang tải không bị reload", async () => {
  reset();
  await armLiveRecovery(7, target);
  text = "Live đang phát";
  await recoverLiveLocation(7);
  text = "Page Unavailable Sorry, something went wrong";
  tab.status = "loading";
  await recoverLiveLocation(7);
  assert.equal(updates.length, 0);
});

test("điều hướng trong lúc kiểm tra và sự kiện đồng thời không gây chuyển sai/lặp", async () => {
  reset();
  await armLiveRecovery(7, target);
  afterScript = () => { tab.url = "https://shopee.vn/buyer/login"; };
  await recoverLiveLocation(7);
  assert.equal(updates.length, 0);
  reset();
  await armLiveRecovery(7, target);
  await Promise.all([recoverLiveLocation(7), recoverLiveLocation(7)]);
  assert.equal(updates.length, 1);
});
test("kéo về trang live khi Shopee đẩy sang trang lỗi chống crawl ngay sau khi lên live", async () => {
  reset();
  await armLiveRecovery(7, target);
  tab.url = "https://shopee.vn/verify/traffic/error?home_url=https%3A%2F%2Flive.shopee.vn%2Fpc%2Fsetup&is_logged_in=true";
  await recoverLiveLocation(7);
  assert.deepEqual(updates, [{ id: 7, url: target }]);
});

test("trang xác minh khác của shopee.vn vẫn không bị kéo đi", async () => {
  reset();
  await armLiveRecovery(7, target);
  tab.url = "https://shopee.vn/verify/captcha";
  await recoverLiveLocation(7);
  assert.equal(updates.length, 0);
});
