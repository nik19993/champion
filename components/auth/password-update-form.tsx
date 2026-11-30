"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { FormEvent, useRef, useState } from "react";

const PASSWORD_POLICY_MESSAGE = "Пароль має містити щонайменше 12 символів, великі й малі латинські літери, цифру та спеціальний символ.";
const PROFILE_RETRY_MESSAGE = "Пароль уже змінено. Не вдалося завершити оновлення профілю. Натисніть «Завершити зміну пароля» або увійдіть з новим паролем.";

function passwordErrorMessage(error: unknown) {
  const details = error && typeof error === "object" ? error as { code?: string; status?: number; name?: string } : {};
  if (details.code === "weak_password") return PASSWORD_POLICY_MESSAGE;
  if (details.code === "same_password") return "Цей пароль уже встановлено. Увійдіть із ним або оберіть інший пароль.";
  if (details.status === 429) return "Забагато спроб. Зачекайте трохи й повторіть збереження.";
  if (error instanceof TypeError || details.name === "AuthRetryableFetchError") return "Не вдалося з’єднатися із сервісом. Перевірте інтернет і повторіть збереження.";
  return "Не вдалося змінити пароль. Повторіть спробу або відкрийте свіже посилання відновлення.";
}

export function PasswordUpdateForm({ client, email = "", onComplete }: { client: SupabaseClient; email?: string; onComplete: () => void }) {
  const requestInFlight = useRef(false);
  const passwordUpdated = useRef(false);
  const [busy, setBusy] = useState(false);
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestInFlight.current) return;
    const form = event.currentTarget;
    // Password managers may fill native inputs without firing React onChange.
    const values = new FormData(form);
    const password = String(values.get("password") ?? "");
    const confirmation = String(values.get("confirmation") ?? "");
    setError(null);
    if (!passwordUpdated.current) {
      if (password.length < 12 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
        setError(PASSWORD_POLICY_MESSAGE);
        return;
      }
      if (password !== confirmation) {
        setError("Паролі не збігаються.");
        return;
      }
    }

    requestInFlight.current = true;
    setBusy(true);
    try {
      if (!passwordUpdated.current) {
        const { error: updateError } = await client.auth.updateUser({ password });
        if (updateError) { setError(passwordErrorMessage(updateError)); return; }
        passwordUpdated.current = true;
        setPasswordSaved(true);
        // Preserve native values until the form is removed. Clearing them here
        // can prevent password managers from saving the newly changed password.
      }
      const { error: profileError } = await client.rpc("complete_password_change");
      if (profileError) { setError(PROFILE_RETRY_MESSAGE); return; }
    } catch (error) {
      setError(passwordUpdated.current ? PROFILE_RETRY_MESSAGE : passwordErrorMessage(error));
      return;
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
    onComplete();
  }

  return (
    <form className="auth-form" onSubmit={submit}>
      {email && <label>Електронна адреса<input name="username" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} value={email} readOnly /></label>}
      <label>Новий пароль<input name="password" type={passwordVisible ? "text" : "password"} minLength={12} autoComplete="new-password" autoCapitalize="none" spellCheck={false} disabled={busy || passwordSaved} required /></label>
      <label>Повторіть пароль<input name="confirmation" type={passwordVisible ? "text" : "password"} minLength={12} autoComplete="new-password" autoCapitalize="none" spellCheck={false} disabled={busy || passwordSaved} required /></label>
      <button className="text-button" type="button" aria-pressed={passwordVisible} onClick={() => setPasswordVisible(value => !value)}>{passwordVisible ? "Приховати паролі" : "Показати паролі"}</button>
      {error && <p className="form-message error" role="alert">{error}</p>}
      <button className="primary-button" type="submit" disabled={busy}>{busy ? "Збереження…" : passwordSaved ? "Завершити зміну пароля" : "Зберегти пароль"}</button>
    </form>
  );
}
