import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Repo là extension ES module, không cần thêm package.json hay thư viện test.
const source = await readFile(new URL("../src/background/capture/recorder-diagnostics.js", import.meta.url), "utf8");
const { captureInitiator, redactLog } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

test("ghi nguồn gọi và giới hạn kích thước stack", () => {
  const frame = { functionName: "pin", scriptId: "12", url: "https://example.test/app.js", lineNumber: 3, columnNumber: 9 };
  const stack = { callFrames: Array(40).fill(frame) };
  stack.parent = stack;
  const captured = captureInitiator({ type: "script", stack });
  assert.equal(captured.stack.callFrames.length, 32);
  assert.deepEqual(captured.stack.callFrames[0], frame);
  assert.equal(captured.stack.parent.parent.parent.parent, undefined);
  assert.equal(captureInitiator(), null);
});

test("che header, JSON lồng và URL; không sửa dữ liệu gốc", () => {
  const input = [{
    requestHeaders: { "X-Livestreaming-Auth": "secret-auth", Cookie: "secret-cookie", "client-info": "device", accept: "application/json" },
    url: "https://example.test/show?session=1&access_token=secret-token",
    requestBody: { item: JSON.stringify({ item_id: 42, stream_key: "secret-key" }) },
    responseBody: { err_code: 0, data: { url: "rtmp://host/live/secret-stream" } },
    initiator: captureInitiator({ type: "script", stack: { callFrames: [{ functionName: "pin", url: "https://example.test/app.js?token=secret-script", lineNumber: 3 }] } }),
  }];
  const output = redactLog(input);
  assert.equal(output[0].requestHeaders.accept, "application/json");
  assert.equal(output[0].requestHeaders["X-Livestreaming-Auth"], "[REDACTED]");
  assert.equal(JSON.parse(output[0].requestBody.item).item_id, 42);
  assert.equal(output[0].responseBody.err_code, 0);
  assert.equal(output[0].initiator.stack.callFrames[0].lineNumber, 3);
  assert.ok(!JSON.stringify(output).includes("secret-"));
  assert.equal(input[0].requestHeaders.Cookie, "secret-cookie");
});

test("bỏ body văn bản hoặc JSON bị cắt, vẫn giữ JSON string hợp lệ", () => {
  assert.equal(redactLog({ responseBody: '{"token":"leak' }).responseBody, "[OMITTED: non-JSON body]");
  assert.deepEqual(JSON.parse(redactLog({ requestBody: '{"item_id":1,"token":"leak"}' }).requestBody), { item_id: 1, token: "[REDACTED]" });
});