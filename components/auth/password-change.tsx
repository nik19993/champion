"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { PasswordUpdateForm } from "@/components/auth/password-update-form";

export function PasswordChange({ client, onComplete }: { client: SupabaseClient; onComplete: () => void }) {
  return (
    <main className="auth-page">
      <section className="auth-card compact">
        <div className="auth-copy">
          <p className="eyebrow">Перший вхід</p>
          <h1>Створіть власний пароль</h1>
          <p>Після збереження входьте з власним паролем. Тимчасовий пароль адміністратора більше не діятиме.</p>
        </div>
        <PasswordUpdateForm client={client} onComplete={onComplete} />
      </section>
    </main>
  );
}
