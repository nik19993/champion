"use client";

import Image from "next/image";
import { Eye, EyeOff } from "lucide-react";
import { FormEvent, useEffect, useId, useRef, useState } from "react";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";

const INVALID_CREDENTIALS_MESSAGE = "Неправильна електронна адреса або пароль.";

function signInErrorMessage(error: unknown) {
  const details = error && typeof error === "object" ? error as { code?: string; status?: number; name?: string } : {};
  if (details.code === "invalid_credentials") return INVALID_CREDENTIALS_MESSAGE;
  if (details.code === "email_not_confirmed") return "Електронну адресу ще не підтверджено. Зверніться до адміністратора.";
  if (details.status === 429 || details.code === "over_request_rate_limit") return "Забагато спроб входу. Зачекайте трохи й повторіть спробу.";
  if (details.status && details.status >= 500) return "Сервіс входу тимчасово недоступний. Повторіть спробу трохи пізніше.";
  if (error instanceof TypeError || details.name === "AuthRetryableFetchError" || details.status === 0) return "Не вдалося з’єднатися із сервісом входу. Перевірте інтернет і повторіть спробу.";
  return "Не вдалося підтвердити вхід. Повторіть спробу.";
}

export function LoginForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const requestInFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [sharedDevice, setSharedDevice] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const passwordId = useId();

  useEffect(() => {
    try { setSharedDevice(window.localStorage.getItem("champion:shared-device") === "true"); }
    catch { /* This preference is optional when browser storage is restricted. */ }
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestInFlight.current) return;
    const form = event.currentTarget;
    // Read native autofill values before busy state disables the inputs.
    const values = new FormData(form);
    const normalizedEmail = String(values.get("email") ?? "").trim().toLowerCase();
    const password = String(values.get("password") ?? "");
    const emailInput = form.elements.namedItem("email") as HTMLInputElement | null;
    if (emailInput) emailInput.value = normalizedEmail;
    setError(null);
    setMessage(null);
    if (!isSupabaseConfigured) {
      setError("Production-каркас готовий, але це середовище ще не підключене до Supabase.");
      return;
    }
    if (!normalizedEmail || !password) {
      setError("Введіть електронну адресу та пароль.");
      return;
    }
    if (!form.checkValidity()) { setError("Перевірте правильність електронної адреси."); form.reportValidity(); return; }
    requestInFlight.current = true;
    setBusy(true);
    try {
      const { data, error } = await getSupabaseBrowserClient().auth.signInWithPassword({ email: normalizedEmail, password });
      if (error || !data.session) { setError(signInErrorMessage(error)); return; }
      // The Auth gate removes this form after success. Keep native values until
      // removal so the browser password manager can offer to save/update them.
      try { window.localStorage.setItem("champion:shared-device", String(sharedDevice)); }
      catch { /* A saved preference is not a prerequisite for a valid sign-in. */ }
    } catch (error) {
      setError(signInErrorMessage(error));
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }

  async function resetPassword() {
    if (requestInFlight.current) return;
    const form = formRef.current;
    const normalizedEmail = form ? String(new FormData(form).get("email") ?? "").trim().toLowerCase() : "";
    const emailInput = form?.elements.namedItem("email") as HTMLInputElement | null;
    if (emailInput) emailInput.value = normalizedEmail;
    setError(null);
    setMessage(null);
    if (!normalizedEmail) {
      setError("Спочатку введіть електронну адресу.");
      return;
    }
    if (emailInput && !emailInput.checkValidity()) { setError("Перевірте правильність електронної адреси."); emailInput.reportValidity(); return; }
    if (!isSupabaseConfigured) {
      setError("Середовище ще не підключене до Supabase.");
      return;
    }
    requestInFlight.current = true;
    setBusy(true);
    try {
      const redirectTo = `${window.location.origin}/password-reset/`;
      const { error } = await getSupabaseBrowserClient().auth.resetPasswordForEmail(normalizedEmail, { redirectTo });
      if (error) { setError("Не вдалося надіслати лист. Спробуйте ще раз або зверніться до адміністратора."); return; }
      setMessage("Якщо користувач існує, посилання для відновлення надіслано на вказану адресу.");
    } catch {
      setError("Не вдалося надіслати лист. Перевірте інтернет і повторіть спробу.");
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="login-title">
        <div className="auth-visual" aria-hidden="true">
          <span className="orbit orbit-one" />
          <span className="orbit orbit-two" />
          <Image className="hero-emblem" src="/champion-club-emblem.jpg" alt="Емблема футбольного клубу Чемпіон" width={200} height={200} priority />
          <p>Кожна дитина — зірка. Наше завдання — допомогти їй розкрити своє світло.</p>
        </div>
        <div className="auth-panel">
          <div className="auth-brand">
            <span className="brand-mark"><Image src="/champion-club-emblem.jpg" alt="" width={52} height={52} priority /></span>
            <div><strong>Клуб Чемпіон</strong><span>захищений робочий простір</span></div>
          </div>
          <div className="auth-copy">
            <p className="eyebrow">Вхід для команди клубу</p>
            <h1 id="login-title">Раді бачити знову</h1>
            <p>Увійдіть за електронною адресою та чинним паролем. Якщо вже змінювали тимчасовий пароль, використовуйте власний.</p>
          </div>
          <form ref={formRef} className="auth-form" onSubmit={signIn} noValidate>
            <label>Електронна адреса<input name="email" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="name@example.com" disabled={busy} required /></label>
            <div className="auth-password-field"><label htmlFor={passwordId}>Пароль</label><div className="auth-password-control"><input id={passwordId} name="password" type={passwordVisible ? "text" : "password"} autoComplete="current-password" disabled={busy} required /><button type="button" aria-label={passwordVisible ? "Приховати пароль" : "Показати пароль"} aria-pressed={passwordVisible} disabled={busy} onClick={() => setPasswordVisible(value => !value)}>{passwordVisible ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}</button></div></div>
            <label className="session-option"><input type="checkbox" checked={sharedDevice} onChange={(event) => setSharedDevice(event.target.checked)} /><span><b>Це спільний комп’ютер</b><small>{sharedDevice ? "Автоматичний вихід після 30 хвилин бездіяльності." : "На особистому пристрої вхід зберігатиметься до 8 годин бездіяльності."}</small></span></label>
            {error && <p className="form-message error" role="alert">{error}</p>}
            {error === INVALID_CREDENTIALS_MESSAGE && <p className="auth-autofill-hint">Автозаповнення може містити старий пароль. Якщо після першого входу ви створили власний пароль, введіть саме його: тимчасовий пароль адміністратора вже не діє.</p>}
            {message && <p className="form-message success" role="status">{message}</p>}
            <button className="primary-button" type="submit" disabled={busy}>{busy ? "Вхід…" : "Увійти"}</button>
            <button className="text-button" type="button" onClick={resetPassword} disabled={busy}>Забули пароль?</button>
          </form>
          <p className="privacy-note">Тренер входить лише за логіном і паролем. Двоетапне підтвердження застосовується тільки до адміністратора.</p>
        </div>
      </section>
    </main>
  );
}
