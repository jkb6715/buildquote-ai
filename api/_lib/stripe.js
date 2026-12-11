// Stripe setup. Keys are read from Vercel's environment variables, never from code.
// Test mode: if STRIPE_TEST_SECRET_KEY is set, it is used instead of STRIPE_SECRET_KEY,
// so the live key can stay saved. Delete STRIPE_TEST_SECRET_KEY to go live again.
import Stripe from 'stripe';

// Price of BuildQuote AI Pro in cents. Change it with the PRO_PRICE_CENTS variable in Vercel.
export const PRO_PRICE_CENTS = Number(process.env.PRO_PRICE_CENTS) || 1900;

let stripe;
export function getStripe() {
  const key = process.env.STRIPE_TEST_SECRET_KEY || process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set in Vercel');
  stripe ??= new Stripe(key);
  return stripe;
}
