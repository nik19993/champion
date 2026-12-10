"use client";

import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { LoginForm } from "@/components/auth/login-form";
import { MfaGate } from "@/components/auth/mfa-gate";
import { PasswordChange } from "@/components/auth/password-change";
import type { Profile } from "@/lib/auth/types";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { AuthCheckTimeoutError, withAuthCheckTimeout } from "@/lib/auth/check-timeout";
import { useAutomaticRefresh } from "@/lib/browser/use-automatic-refresh";

type State =
  | { kind: "checking" }
  | { kind: "signed-out" }
  | { kind: "blocked"; message: string }
  | { kind: "ready"; session: Session; profile: Profile };

const PROFILE_FIELDS = "id, full_name, first_name, last_name, middle_name, email, role, status, must_change_password";

async function resolveProfile(client: SupabaseClient, session: Session, signal: AbortSignal): Promise<State> {
  const { data, error } = await client
    .from("profiles")
    .select(PROFILE_FIELDS)
    .eq("id", session.user.id)
    .abortSignal(signal)
    .maybeSingle();

  if (error) return { kind: "blocked", message: "Не вдалося перевірити профіль. Спробуйте увійти ще раз." };
  if (!data) return { kind: "blocked", message: "Профіль ще не створено. Зверніться до адміністратора." };
  const profile = data as Profile;
  if (profile.status === "invited") return { kind: "blocked", message: "Доступ очікує активації адміністратором." };
  if (profile.status !== "active") return { kind: "blocked", message: "Доступ призупинено. Зверніться до адміністратора." };
  return { kind: "ready", session, profile };
}

export function AuthGate() {
  const [state, setState] = useState<State>(() => isSupabaseConfigured ? { kind: "checking" } : { kind: "signed-out" });
  const [mfaVerified, setMfaVerified] = useState(false);
  const [passwordChangedUserId, setPasswordChangedUserId] = useState<string | null>(null);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const signOutInFlight = useRef(false);
  const readyUserId = useRef<string | null>(null);
  const handleMfaVerified = useCallback(() => setMfaVerified(true), []);
  const handleMfaRequired = useCallback(() => setMfaVerified(false), []);
  const activeProfileId = state.kind === "ready" ? state.profile.id : null;
  const refreshProfile = useCallback(async () => {
    if (!activeProfileId) return;
    const result = await getSupabaseBrowserClient().from("profiles").select(PROFILE_FIELDS)
      .eq("id", activeProfileId).abortSignal(AbortSignal.timeout(20000)).maybeSingle();
    if (result.error || readyUserId.current !== activeProfileId) return;
    const next = result.data as Profile | null;
    if (!next || next.status !== "active") {
      readyUserId.current = null;
      setState(current => current.kind === "ready" && current.profile.id === activeProfileId
        ? { kind: "blocked", message: "Доступ до профілю призупинено. Зверніться до адміністратора." } : current);
      return;
    }
    setState(current => current.kind === "ready" && current.profile.id === activeProfileId
      && JSON.stringify(current.profile) !== JSON.stringify(next) ? { ...current, profile: next } : current);
  }, [activeProfileId]);
  useAutomaticRefresh(refreshProfile, Boolean(activeProfileId));

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    void (async () => {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
      if ("caches" in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.filter((key) => key.startsWith("champion-shell-")).map((key) => window.caches.delete(key)));
      }
    })().catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const client = getSupabaseBrowserClient();
    let active = true;
    let resolution = 0;
    let authTimer: number | undefined;
    let profileRequest: AbortController | undefined;

    async function applySession(session: Session | null) {
      if (!active) return;
      profileRequest?.abort();
      const request = ++resolution;
      if (session && readyUserId.current === session.user.id) {
        setState((current) => current.kind === "ready" ? { ...current, session } : current);
        return;
      }
      setMfaVerified(false);
      setPasswordChangedUserId(null);
      readyUserId.current = null;
      if (!session) {
        setState({ kind: "signed-out" });
        return;
      }
      setState({ kind: "checking" });
      const controller = new AbortController();
      profileRequest = controller;
      let next: State;
      try {
        next = await withAuthCheckTimeout(resolveProfile(client, session, controller.signal));
      } catch (error) {
        next = { kind: "blocked", message: error instanceof AuthCheckTimeoutError ? "Перевірка профілю триває надто довго. Перевірте інтернет і повторіть спробу." : "Не вдалося перевірити профіль. Спробуйте увійти ще раз." };
      } finally { controller.abort(); }
      if (active && request === resolution) {
        readyUserId.current = next.kind === "ready" ? next.profile.id : null;
        setState(next);
      }
    }

    const initialResolution = resolution;
    void withAuthCheckTimeout(client.auth.getSession()).then(({ data }) => {
      if (active && resolution === initialResolution) return applySession(data.session);
    }).catch((error) => {
      if (active && resolution === initialResolution) {
        setState({ kind: "blocked", message: error instanceof AuthCheckTimeoutError ? "Не вдалося дочекатися перевірки сесії. Перевірте інтернет і повторіть спробу." : "Не вдалося відновити сесію. Спробуйте увійти ще раз." });
      }
    });
    const { data: listener } = client.auth.onAuthStateChange((event, session) => {
      window.clearTimeout(authTimer);
      if (event === "PASSWORD_RECOVERY") {
        window.location.replace("/password-reset/");
        return;
      }
      if (!session) { void applySession(null); return; }
      // Profile queries can acquire the Auth session lock. Start them after
      // Supabase has finished notifying subscribers and released that lock.
      authTimer = window.setTimeout(() => { void applySession(session); }, 0);
    });

    return () => {
      active = false;
      window.clearTimeout(authTimer);
      profileRequest?.abort();
      listener.subscription.unsubscribe();
    };
  }, [checkAttempt]);

  function retryCheck() {
    setSignOutError(null);
    readyUserId.current = null;
    setState({ kind: "checking" });
    setCheckAttempt(attempt => attempt + 1);
  }

  async function returnToLogin() {
    if (signOutInFlight.current) return;
    signOutInFlight.current = true;
    setSigningOut(true); setSignOutError(null);
    try {
      const { error } = await withAuthCheckTimeout(getSupabaseBrowserClient().auth.signOut());
      if (error) throw error;
      readyUserId.current = null;
      setState({ kind: "signed-out" });
    } catch { setSignOutError("Не вдалося завершити сеанс. Перевірте інтернет і повторіть спробу."); }
    finally { signOutInFlight.current = false; setSigningOut(false); }
  }

  if (state.kind === "checking") {
    return <main className="loading-screen"><span className="loading-star" aria-hidden="true">★</span><p>Перевіряємо захищений доступ…</p></main>;
  }
  if (state.kind === "signed-out") return <LoginForm />;
  if (state.kind === "blocked") {
    return (
      <main className="loading-screen">
        <section className="status-card"><span aria-hidden="true">✦</span><h1>Доступ недоступний</h1><p>{state.message}</p>{signOutError && <p role="alert">{signOutError}</p>}<div className="auth-retry-actions"><button className="primary-button" disabled={signingOut} onClick={retryCheck}>Повторити перевірку</button><button className="primary-button" disabled={signingOut} onClick={() => void returnToLogin()}>Повернутися до входу</button></div></section>
      </main>
    );
  }
  if (state.profile.role === "admin" && !mfaVerified) {
    return <MfaGate client={getSupabaseBrowserClient()} onVerified={handleMfaVerified} />;
  }
  if (state.profile.must_change_password && passwordChangedUserId !== state.profile.id) {
    return <PasswordChange client={getSupabaseBrowserClient()} email={state.profile.email ?? state.session.user.email ?? ""} onComplete={() => setPasswordChangedUserId(state.profile.id)} />;
  }
  return <AppShell client={getSupabaseBrowserClient()} profile={state.profile} onMfaRequired={handleMfaRequired} />;
}
