// POST /api/checkout: starts a Stripe Checkout subscription for BuildQuote AI Pro (billed monthly).
import { getAccount } from './_lib/db.js';
import { requireUser, send, siteOrigin } from './_lib/http.js';
import { getStripe, PRO_PRICE_CENTS } from './_lib/stripe.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  const userId = await requireUser(req, res);
  if (!userId) return;

  try {
    const account = await getAccount(userId);
    if (!account) return send(res, 404, { error: 'Account not found' });
    if (account.plan === 'pro') return send(res, 400, { error: 'You already have Pro.' });

    const origin = siteOrigin(req);
    const session = await getStripe().checkout.sessions.create({
      mode: 'subscription',
      line_items: [{
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: PRO_PRICE_CENTS,
          recurring: { interval: 'month' },
          product_data: {
            name: 'BuildQuote AI Pro',
            description: 'Unlimited AI proposals, scopes of work and material checklists.',
          },
        },
      }],
      client_reference_id: userId,
      customer_email: account.user.email,
      metadata: { user_id: userId },
      subscription_data: { metadata: { user_id: userId } },
      success_url: `${origin}/app.html?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/app.html?checkout=cancelled`,
    });
    return send(res, 200, { url: session.url });
  } catch (err) {
    console.error('checkout failed:', err);
    return send(res, 500, {
      error: err.message.includes('STRIPE_SECRET_KEY') ? err.message : 'Could not start checkout. Please try again.',
    });
  }
}
