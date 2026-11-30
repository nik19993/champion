export function AppShell({ client }) {
  return <main><h1>Тестовий робочий простір</h1><button onClick={() => void client.auth.signOut()}>Тестовий вихід</button></main>;
}
export function MfaGate() { return <main>Потрібна перевірка адміністратора</main>; }
