// Chỉ giữ metadata nguồn gọi; không đọc biến, cookie hay mã nguồn của trang.
export function captureInitiator(initiator) {
  if (!initiator) return null;
  const stackOf = (stack, depth = 0) => {
    if (!stack || depth >= 4) return undefined;
    return {
      callFrames: (stack.callFrames || []).slice(0, 32).map((frame) => ({
        functionName: frame.functionName,
        scriptId: frame.scriptId,
        url: frame.url,
        lineNumber: frame.lineNumber,
        columnNumber: frame.columnNumber,
      })),
      parent: stackOf(stack.parent, depth + 1),
    };
  };
  return {
    type: initiator.type,
    url: initiator.url,
    lineNumber: initiator.lineNumber,
    columnNumber: initiator.columnNumber,
    stack: stackOf(initiator.stack),
  };
}

const REDACTED = "[REDACTED]";
const sensitive = (key) => /cookie|authorization|password|secret|token|signature|stream.?key|push.?url|rtmp|device.?id|client-info|livestreaming-auth|af-ac-enc|x-sap-/i.test(key);

function safeText(text) {
  return text
    .replace(/\bBearer\s+[^\s"'<>]+/gi, `Bearer ${REDACTED}`)
    .replace(/rtmps?:\/\/[^\s"'<>]+/gi, REDACTED)
    .replace(/([?&])([^=&#\s]+)=([^&#\s"'<>]*)/g, (match, sep, key) => {
      let decoded = key;
      try { decoded = decodeURIComponent(key); } catch { /* URL không hợp lệ */ }
      return sensitive(decoded) ? `${sep}${key}=${REDACTED}` : match;
    });
}

// Tạo bản sao khi xuất, áp dụng cả log cũ. JSON lồng trong `item` vẫn giữ kiểu string.
export function redactLog(value, key = "") {
  if (sensitive(key)) return REDACTED;
  if (Array.isArray(value)) return value.map((item) => redactLog(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redactLog(item, name)]));
  }
  if (typeof value !== "string") return value;
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object") return JSON.stringify(redactLog(parsed));
  } catch { /* không phải JSON đầy đủ */ }
  // Body văn bản/JSON bị cắt có thể chứa secret không thể nhận diện theo key.
  if (/^(requestBody|responseBody)$/i.test(key)) return "[OMITTED: non-JSON body]";
  return safeText(value);
}