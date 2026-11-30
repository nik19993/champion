export const AUTH_REQUEST_TIMEOUT_MS = 20_000;

// Keep a lost Auth request from disabling the login form indefinitely. Database,
// Storage and file uploads keep their original timing and cancellation behavior.
export function createAuthFetch(baseFetch: typeof fetch = globalThis.fetch.bind(globalThis), milliseconds = AUTH_REQUEST_TIMEOUT_MS): typeof fetch {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let path: string;
    try { path = new URL(url).pathname; } catch { return baseFetch(input, init); }
    if (!path.startsWith("/auth/v1/")) return baseFetch(input, init);
    const controller = new AbortController();
    const original = init?.signal ?? (input instanceof Request ? input.signal : null);
    const abort = () => controller.abort(original?.reason);
    if (original?.aborted) abort();
    else original?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => controller.abort(new DOMException("Auth request timed out", "TimeoutError")), milliseconds);
    try { return await baseFetch(input, { ...init, signal: controller.signal }); }
    finally { clearTimeout(timer); original?.removeEventListener("abort", abort); }
  };
}
