"use client";

import Image from "next/image";
import Link from "next/link";
import type { Session } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { MfaGate } from "@/components/auth/mfa-gate";
import { PasswordUpdateForm } from "@/components/auth/password-update-form";

type RecoveryState = "checking" | "mfa" | "ready" | "invalid" | "complete";

export default function PasswordResetPage() {
  const [recoveryState, setRecoveryState] = useState<RecoveryState>("checking");
  const [email, setEmail] = useState("");

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setRecoveryState("invalid");
      return;
    }

    const client = getSupabaseBrowserClient();
    let active = true;
    let version = 0;

    function applySession(session: Session | null) {
      if (!active) return;
      const ticket = ++version;
      if (!session) { setEmail(""); setRecoveryState("invalid"); return; }
      setEmail(session.user.email ?? "");
      setRecoveryState("checking");
      // Keep Auth API calls outside the auth-state callback to avoid its lock.
      window.setTimeout(() => {
        void client.auth.mfa.getAuthenticatorAssuranceLevel().then((result) => {
          if (!active || ticket !== version) return;
          if (result.error || !result.data) { setRecoveryState("invalid"); return; }
          setRecoveryState(result.data.nextLevel === "aal2" && result.data.currentLevel !== "aal2" ? "mfa" : "ready");
        }).catch(() => { if (active && ticket === version) setRecoveryState("invalid"); });
      }, 0);
    }

    const { data: listener } = client.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" || event === "SIGNED_IN" || event === "INITIAL_SESSION") {
        applySession(session);
      }
      if (event === "SIGNED_OUT") applySession(null);
    });

    void client.auth.getSession().then(({ data, error: sessionError }) => {
      if (sessionError) {
        if (active) setRecoveryState("invalid");
        return;
      }
      applySession(data.session);
    }).catch(() => { if (active) setRecoveryState("invalid"); });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  if (recoveryState === "checking") {
    return <main className="loading-screen"><span className="loading-star" aria-hidden="true">★</span><p>Перевіряємо посилання відновлення…</p></main>;
  }

  if (recoveryState === "invalid") {
    return (
      <main className="auth-page">
        <section className="status-card">
          <span aria-hidden="true">✦</span>
          <h1>Посилання недійсне</h1>
          <p>Поверніться до входу та запросіть нове посилання для відновлення пароля.</p>
          <Link className="primary-button auth-primary-link" href="/">Повернутися до входу</Link>
        </section>
      </main>
    );
  }

  if (recoveryState === "mfa") return <MfaGate client={getSupabaseBrowserClient()} onVerified={() => setRecoveryState("ready")} />;

  if (recoveryState === "complete") {
    return (
      <main className="auth-page">
        <section className="status-card">
          <span aria-hidden="true">✦</span>
          <h1>Пароль оновлено</h1>
          <p>Надалі використовуйте новий пароль для входу до застосунку.</p>
          <p>Якщо iPhone або браузер пропонує оновити збережений пароль, підтвердьте оновлення.</p>
          <Link className="primary-button auth-primary-link" href="/">Продовжити</Link>
        </section>
      </main>
    );
  }

  return (
    <main className="auth-page">
      <section className="auth-card compact" aria-labelledby="reset-title">
        <div className="auth-brand">
          <span className="brand-mark"><Image src="/champion-club-emblem.jpg" alt="" width={52} height={52} priority /></span>
          <div><strong>Клуб Чемпіон</strong><span>захищений робочий простір</span></div>
        </div>
        <div className="auth-copy">
          <p className="eyebrow">Відновлення доступу</p>
          <h1 id="reset-title">Новий пароль</h1>
          <p>Введіть новий пароль після переходу за посиланням із листа.</p>
        </div>
        <PasswordUpdateForm client={getSupabaseBrowserClient()} email={email} onComplete={() => setRecoveryState("complete")} />
        <Link className="text-link center" href="/">Повернутися до входу</Link>
      </section>
    </main>
  );
}
