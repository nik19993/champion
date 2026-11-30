"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useState } from "react";
import { PasswordUpdateForm } from "@/components/auth/password-update-form";

export function PasswordChange({ client, email = "", onComplete }: { client: SupabaseClient; email?: string; onComplete: () => void }) {
  const [saved, setSaved] = useState(false);
  if (saved) {
    return <main className="auth-page"><section className="status-card"><span aria-hidden="true">✓</span><h1>Власний пароль збережено</h1><p>Для наступних входів використовуйте щойно створений власний пароль.</p><p>Тимчасовий пароль адміністратора більше не діє.</p><p>Якщо iPhone або браузер пропонує оновити збережений пароль, підтвердьте оновлення.</p><button className="primary-button" type="button" onClick={onComplete}>Перейти до застосунку</button></section></main>;
  }
  return (
    <main className="auth-page">
      <section className="auth-card compact">
        <div className="auth-copy">
          <p className="eyebrow">Перший вхід</p>
          <h1>Створіть власний пароль</h1>
          <p>Після збереження входьте з власним паролем. Тимчасовий пароль адміністратора більше не діятиме.</p>
        </div>
        <PasswordUpdateForm client={client} email={email} onComplete={() => setSaved(true)} />
      </section>
    </main>
  );
}
