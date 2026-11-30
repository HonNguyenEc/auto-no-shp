import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";

const source = await readFile(new URL("../src/background/live/app-client.js", import.meta.url), "utf8");
function setup(result = [null, {}]) {
  const calls = [];
  const client = {
    defaults: { baseURL: "/webapi/v1" }, interceptors: { request: {}, response: {} },
    post: async (...args) => { calls.push(args); return result; },
  };
  const runtime = Object.assign(() => { throw new Error("must not initialize modules"); }, { m: {}, c: { 6: { exports: { e: client } } } });
  const context = vm.createContext({ URL, crypto: { randomUUID: () => "test" }, location: new URL("https://live.shopee.vn/pc/live?session=123"),
    document: { scripts: [{ src: "https://live.shopee.vn/pc/static/js/bundle.1f51cc1e4c4c4748fa84.js" }] }, runtime,
  });
  vm.runInContext(`window = { webpackJsonp: [] }; window.webpackJsonp.push = function(payload) {
    Array.prototype.push.call(this, payload);
    const id = payload[2][0][0]; runtime.m[id] = payload[1][id]; runtime.c[id] = {};
    payload[1][id]({}, {}, runtime);
  }; ${source.replace(/export /g, "")}`, context);
  return { context, runtime, calls, client, pin: () => vm.runInContext('pageAppPin("123", "{\\"item_id\\":42}")', context) };
}

test("pin qua instance đang có, không fetch, dọn module tạm", async () => {
  const s = setup(); const res = await s.pin();
  assert.equal(res.body.err_code, 0);
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0][0], "/session/123/show");
  assert.equal(s.calls[0][1].item, '{"item_id":42}');
  assert.deepEqual(Object.keys(s.runtime.c), ["6"]);
  assert.equal(s.context.window.webpackJsonp.length, 0);
});
test("sai trang, build, client hoặc origin: không gửi request", async () => {
  for (const change of [
    (s) => { s.context.location = new URL("https://live.shopee.vn/verify"); },
    (s) => { s.context.document.scripts = []; },
    (s) => { delete s.runtime.c[6]; },
    (s) => { s.client.defaults.baseURL = "https://other.test/webapi/v1"; },
  ]) {
    const s = setup(); change(s); assert.equal((await s.pin()).status, 0); assert.equal(s.calls.length, 0);
  }
});
test("lỗi nghiệp vụ và kết quả lạ không thành công, không retry", async () => {
  for (const result of [[{ type: 2, message: "denied", raw: { code: 7940003 } }], [], [undefined], { data: {} }]) {
    const s = setup(result); const res = await s.pin();
    assert.notEqual(res.body.err_code, 0); assert.equal(s.calls.length, 1);
  }
});
test("chỉ lưu URL đúng trang live, loại query thừa", async () => {
  const text = await readFile(new URL("../src/background/live/live-location.js", import.meta.url), "utf8");
  const { liveUrl } = await import(`data:text/javascript;base64,${Buffer.from(text).toString("base64")}`);
  assert.equal(liveUrl("https://live.shopee.vn/pc/live?session=123&token=secret"), "https://live.shopee.vn/pc/live?session=123");
  for (const url of ["https://other.test/pc/live?session=123", "https://live.shopee.vn/verify?session=123", "https://live.shopee.vn/pc/live?session=bad"]) assert.equal(liveUrl(url), "");
});