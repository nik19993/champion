export const isSupabaseConfigured = true;
export function getSupabaseBrowserClient() { return window.passwordInputQa.client; }
export function MfaGate() { return <p>Потрібне підтвердження MFA</p>; }
export default function Link({ href, children, ...props }) { return <a href={href} {...props}>{children}</a>; }
