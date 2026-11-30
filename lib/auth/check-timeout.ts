export const AUTH_CHECK_TIMEOUT_MS = 20_000;

export class AuthCheckTimeoutError extends Error {
  constructor() { super("Auth check timed out"); this.name = "AuthCheckTimeoutError"; }
}

// Bound read-side UI checks. The Auth SDK still owns its session lifecycle;
// effect-generation guards ignore results from checks that were retried.
export function withAuthCheckTimeout<T>(request: PromiseLike<T>, milliseconds = AUTH_CHECK_TIMEOUT_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new AuthCheckTimeoutError()), milliseconds);
    Promise.resolve(request).then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}
