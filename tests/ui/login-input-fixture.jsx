import { createRoot } from "react-dom/client";
import { AuthGate } from "../../components/auth/auth-gate";

// Synthetic accounts and responses only. No request reaches a real Auth service.
const subscribers = new Set();
const qa = {
  mode: new URL(location.href).searchParams.get("mode") ?? "invalid", calls: [], resetCalls: [], session: null, release: null, pendingSessions: [], pendingProfiles: [],
  emit(event, session = qa.session) { for (const callback of subscribers) callback(event, session); },
};
qa.client = {
  auth: {
    async getSession() {
      if (qa.mode === "session-pending") return new Promise(resolve => qa.pendingSessions.push(resolve));
      if (qa.mode === "session-error") throw new TypeError("Synthetic session failure");
      return { data: { session: qa.session }, error: null };
    },
    onAuthStateChange(callback) {
      subscribers.add(callback);
      if (!qa.mode.startsWith("session-")) queueMicrotask(() => callback("INITIAL_SESSION", qa.session));
      return { data: { subscription: { unsubscribe() { subscribers.delete(callback); } } } };
    },
    async signInWithPassword(credentials) {
      qa.calls.push({ ...credentials });
      if (qa.mode === "pending") await new Promise(resolve => { qa.release = resolve; });
      if (qa.mode === "network") throw new TypeError("Failed to fetch");
      if (qa.mode === "rate") return { data: { session: null }, error: { code: "over_request_rate_limit", status: 429 } };
      if (qa.mode === "unconfirmed") return { data: { session: null }, error: { code: "email_not_confirmed", status: 400 } };
      if (qa.mode === "server") return { data: { session: null }, error: { name: "AuthRetryableFetchError", status: 503 } };
      if (qa.mode === "no-session") return { data: { session: null }, error: null };
      if (qa.mode === "success") {
        qa.session = { user: { id: "synthetic-coach", last_sign_in_at: new Date().toISOString() } };
        qa.emit("SIGNED_IN");
        return { data: { session: qa.session }, error: null };
      }
      return { data: { session: null }, error: { code: "invalid_credentials", status: 400 } };
    },
    async resetPasswordForEmail(email, options) {
      qa.resetCalls.push({ email, options });
      return { data: {}, error: null };
    },
    async signOut() { if(qa.mode==="signout-error")throw new TypeError("Synthetic signout failure");qa.session = null; qa.emit("SIGNED_OUT", null); return { error: null }; },
  },
  from() { return { select() { return { eq() { return { abortSignal() { return this; }, async maybeSingle() {
    if (qa.mode === "profile-pending") return new Promise(resolve => qa.pendingProfiles.push(resolve));
    if (qa.mode === "profile-error") return {data:null,error:{message:"Synthetic profile failure"}};
    if (qa.mode === "profile-missing") return {data:null,error:null};
    return { data: { id: "synthetic-coach", full_name: "Тестовий тренер", role: qa.mode === "admin" ? "admin" : "coach", status: qa.mode === "suspended" ? "suspended" : qa.mode === "invited" ? "invited" : "active", must_change_password: qa.mode === "first-password" }, error: null };
  } }; } }; } }; },
};
if (["profile-pending","profile-error","profile-missing","suspended","invited","admin","first-password"].includes(qa.mode)) qa.session={user:{id:"synthetic-coach"}};
window.loginInputQa = qa;
createRoot(document.getElementById("root")).render(<AuthGate />);
