// Shared sign-in helpers for BuildQuote AI.
// Accounts and passwords are handled by Neon Auth: passwords are hashed and
// stored in the Neon database (neon_auth schema), never in this site's code.
import { createAuthClient } from './vendor/neon-auth.js';

// Public endpoint for Neon Auth on the "production" branch. This URL is not a secret.
export const NEON_AUTH_URL =
  'https://ep-snowy-glitter-bec8wytu.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth';

export const auth = createAuthClient(NEON_AUTH_URL);

export async function currentUser() {
  try {
    const { data } = await auth.getSession();
    return data?.user ?? null;
  } catch {
    return null;
  }
}

// Calls one of our /api functions as the signed-in user. Throws an Error with the
// server's message on failure; err.status and err.body hold the details.
export async function api(path, options = {}) {
  // Neon Auth's library puts a signed token for the current user in session.token.
  let token = null;
  try {
    const { data } = await auth.getSession();
    token = data?.session?.token ?? null;
  } catch { /* treated as signed out below */ }
  const res = await fetch(path, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  let body = {};
  try { body = await res.json(); } catch { /* non-JSON error page */ }
  if (!res.ok) {
    const err = new Error(body.error || `Request failed (HTTP ${res.status})`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

// Sends the user to Stripe Checkout to buy Pro.
export async function startCheckout() {
  const { url } = await api('/api/checkout', { method: 'POST', body: '{}' });
  location.href = url;
}

// Swap the nav link between "Sign in" and "Open app".
export async function updateNav() {
  const link = document.querySelector('[data-auth-link]');
  if (!link) return;
  const user = await currentUser();
  if (user) {
    link.textContent = 'Open app';
    link.href = 'app.html';
  }
}
