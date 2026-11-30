import { BACKENDS } from "../../shared/config.js";
import { MSG } from "../../shared/messages.js";
import { getPrefs } from "../../shared/storage.js";
import { $, el, setMsg } from "../lib/dom.js";
import { call } from "../lib/rpc.js";

let bound = false;

export async function showLoginView({ onLoggedIn, notice = "" }) {
  $("main-view").hidden = true;
  $("login-view").hidden = false;

  const prefs = await getPrefs();
  const select = $("backend-select");
  const options = BACKENDS.some((b) => b.url === prefs.backendUrl)
    ? BACKENDS
    : [...BACKENDS, { label: prefs.backendUrl, url: prefs.backendUrl }];
  select.replaceChildren(...options.map((b) => el("option", { value: b.url, textContent: `${b.label} — ${b.url}` })));
  select.value = prefs.backendUrl;

  setMsg($("login-error"), notice, notice ? "error" : "");
  $("email").focus();

  if (bound) return;
  bound = true;
  $("login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const btn = $("login-btn");
    btn.disabled = true;
    setMsg($("login-error"), "");
    try {
      await call(MSG.LOGIN, {
        backendUrl: select.value,
        email: $("email").value,
        password: $("password").value,
      });
      $("password").value = "";
      await onLoggedIn();
    } catch (e) {
      setMsg($("login-error"), e.message, "error");
    } finally {
      btn.disabled = false;
    }
  });
}
