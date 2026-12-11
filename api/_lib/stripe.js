// Stripe setup. Keys are read from Vercel's environment variables, never from code.
// Test mode: if STRIPE_TEST_SECRET_KEY is set, it is used instead of STRIPE_SECRET_KEY,
// so the live key can stay saved. Delete STRIPE_TEST_SECRET_KEY to go live again.
import Stripe from 'stripe';

// Monthly price of BuildQuote AI Pro in cents. Change it with the PRO_PRICE_CENTS variable in Vercel.
export const PRO_PRICE_CENTS = Number(process.env.PRO_PRICE_CENTS) || 1999;

let stripe;
export function getStripe() {
  const key = process.env.STRIPE_TEST_SECRET_KEY || process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set in Vercel');
  stripe ??= new Stripe(key);
  return stripe;
}

// When the period a subscription has paid for ends. Newer Stripe API versions keep it
// on the subscription item; older ones on the subscription.
export function subscriptionPeriodEnd(sub) {
  const seconds = sub.items?.data?.[0]?.current_period_end ?? sub.current_period_end;
  return new Date(seconds * 1000);
}

// The details grantPro needs from a completed Checkout session.
export async function subscriptionDetails(session) {
  if (!session.subscription) return {};
  const sub = typeof session.subscription === 'string'
    ? await getStripe().subscriptions.retrieve(session.subscription)
    : session.subscription;
  return {
    subscriptionId: sub.id,
    customerId: typeof session.customer === 'string' ? session.customer : session.customer?.id,
    proUntil: subscriptionPeriodEnd(sub),
  };
}
