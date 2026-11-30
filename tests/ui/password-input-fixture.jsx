import { createRoot } from "react-dom/client";
import { PasswordChange } from "../../components/auth/password-change";
import PasswordResetPage from "../../app/password-reset/page";

const subscribers = new Set();
const params = new URL(location.href).searchParams;
const qa = {
  mode: "success", updates: [], completions: 0, finished: false, release: null,
  session: params.get("guard") === "invalid" ? null : { user: { id: "synthetic-coach", email: "synthetic@example.test" } },
};
qa.client = {
  auth: {
    async getSession() {
      if (params.get("guard") === "network") throw new TypeError("Synthetic session failure");
      return { data: { session: qa.session }, error: null };
    },
    onAuthStateChange(callback) {
      subscribers.add(callback);
      if (params.get("guard") !== "network") queueMicrotask(() => callback("INITIAL_SESSION", qa.session));
      return { data: { subscription: { unsubscribe() { subscribers.delete(callback); } } } };
    },
    mfa: { async getAuthenticatorAssuranceLevel() {
      return { data: { currentLevel: "aal1", nextLevel: params.get("guard") === "mfa" ? "aal2" : "aal1" }, error: null };
    } },
    async updateUser(values) {
      qa.updates.push({ ...values });
      if (qa.mode === "pending") await new Promise(resolve => { qa.release = resolve; });
      if (qa.mode === "network") throw new TypeError("Synthetic network failure");
      return { data: {}, error: qa.mode === "rejected" ? { code: "weak_password" } : null };
    },
  },
  async rpc(name) {
    if (name !== "complete_password_change") throw new Error("Unexpected synthetic RPC");
    qa.completions++;
    if (qa.mode === "profile-network") throw new TypeError("Synthetic network failure");
    return { data: null, error: qa.mode === "profile" ? { code: "synthetic" } : null };
  },
};
window.passwordInputQa = qa;
const reset = params.get("flow") === "reset";
createRoot(document.getElementById("root")).render(reset ? <PasswordResetPage /> : <PasswordChange client={qa.client} email="synthetic@example.test" onComplete={() => { qa.finished = true; }} />);
