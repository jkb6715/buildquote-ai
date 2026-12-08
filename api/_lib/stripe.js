// Stripe setup. STRIPE_SECRET_KEY is read from Vercel's environment variables, never from code.
import Stripe from 'stripe';

// Price of BuildQuote AI Pro in cents. Change it with the PRO_PRICE_CENTS variable in Vercel.
export const PRO_PRICE_CENTS = Number(process.env.PRO_PRICE_CENTS) || 1900;

let stripe;
export function getStripe() {
  if (!process.env.STRIPE_SECRET_KEY) throw new Error('STRIPE_SECRET_KEY is not set in Vercel');
  stripe ??= new Stripe(process.env.STRIPE_SECRET_KEY);
  return stripe;
}
