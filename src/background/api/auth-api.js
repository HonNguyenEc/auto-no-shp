import { clearSession, setSession } from "../../shared/storage.js";
import { rawFetch } from "./http-client.js";

// POST /auth/login — ô mật khẩu nhận cả mật khẩu shop lẫn app key của máy vận hành.
export async function login(backendUrl, email, password) {
  const data = await rawFetch(backendUrl, "/auth/login", {
    method: "POST",
    body: { email: email.trim(), password },
  });
  await setSession({
    backendUrl,
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    user: data.user,
  });
  return data.user;
}

// Chỉ xoá token trên máy này. Không gọi POST /auth/logout: với đăng nhập bằng
// mật khẩu, API đó thu hồi refresh token của tài khoản trên MỌI thiết bị.
export async function logout() {
  await clearSession();
}
