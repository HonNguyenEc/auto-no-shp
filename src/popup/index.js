import { MSG } from "../shared/messages.js";
import { call } from "./lib/rpc.js";
import { showLoginView } from "./views/login-view.js";
import { showMainView } from "./views/main-view.js";

async function render(notice = "") {
  const state = await call(MSG.GET_STATE);
  if (!state.loggedIn) {
    await showLoginView({ onLoggedIn: () => render(), notice });
    return;
  }
  await showMainView({
    user: state.user,
    backendUrl: state.backendUrl,
    onLogout: () => render(),
    onAuthExpired: (message) => render(message),
  });
}

render();
