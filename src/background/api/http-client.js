import { API_PREFIX, REQUEST_TIMEOUT_MS } from "../../shared/config.js";
import { clearSession, getSession, saveTokens } from "../../shared/storage.js";

export class ApiError extends Error {
  constructor(status, message, body = null) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

// BE trả { detail, error: { code, message, request_id } }; lỗi validate thì detail là mảng.
function errorMessage(body, status) {
  if (body && typeof body === "object") {
    if (body.error?.message) return body.error.message;
    if (typeof body.detail === "string") return body.detail;
    if (Array.isArray(body.detail)) return body.detail.map((d) => d.msg).join("; ");
  }
  if (typeof body === "string" && body) return body.slice(0, 200);
  return `HTTP ${status}`;
}

function buildUrl(baseUrl, path, query) {
  const url = new URL(`${baseUrl.replace(/\/+$/, "")}${API_PREFIX}${path}`);
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
  }
  return url;
}

// Gọi BE không qua cơ chế refresh token (dùng cho login/refresh).
export async function rawFetch(baseUrl, path, { method = "GET", query, body, token } = {}) {
  const url = buildUrl(baseUrl, path, query);
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    throw new ApiError(0, `Không kết nối được backend ${url.origin} (${e.message})`);
  }

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) throw new ApiError(res.status, errorMessage(data, res.status), data);
  return data;
}

// Một lần refresh dùng chung cho các request cùng gặp 401.
let refreshing = null;

function refreshTokens(session) {
  refreshing ??= rawFetch(session.backendUrl, "/auth/refresh", {
    method: "POST",
    body: { refresh_token: session.refreshToken },
  })
    .then((t) => saveTokens(t.access_token, t.refresh_token))
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

// Gọi BE bằng access token; gặp 401 thì refresh một lần rồi gọi lại.
export async function apiRequest(path, options = {}) {
  const session = await getSession();
  if (!session?.accessToken) throw new ApiError(401, "Chưa đăng nhập");

  try {
    return await rawFetch(session.backendUrl, path, { ...options, token: session.accessToken });
  } catch (e) {
    if (e.status !== 401) throw e;
  }

  try {
    await refreshTokens(session);
  } catch (e) {
    if (e.status === 401) {
      await clearSession();
      throw new ApiError(401, "Phiên đăng nhập đã hết hạn, hãy đăng nhập lại");
    }
    throw e;
  }
  const fresh = await getSession();
  return rawFetch(fresh.backendUrl, path, { ...options, token: fresh.accessToken });
}
