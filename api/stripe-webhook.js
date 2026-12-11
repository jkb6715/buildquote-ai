// POST /api/stripe-webhook: Stripe calls this after a payment, so Pro is unlocked
// even if the customer closes the tab before returning to the site.
// Optional: needs STRIPE_WEBHOOK_SECRET (from the webhook you add in the Stripe dashboard).
import { grantPro } from './_lib/db.js';
import { getStripe, subscriptionDetails } from './_lib/stripe.js';

export async function POST(request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return Response.json({ error: 'Webhook not configured' }, { status: 501 });

  const payload = await request.text();
  let event;
  try {
    event = getStripe().webhooks.constructEvent(payload, request.headers.get('stripe-signature'), secret);
  } catch (err) {
    console.error('stripe-webhook: bad signature', err.message);
    return Response.json({ error: 'Invalid signature' }, { status: 400 });
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    if (session.payment_status === 'paid' && session.client_reference_id) {
      await grantPro(session.client_reference_id, session.id, session.amount_total, await subscriptionDetails(session));
    }
  }
  return Response.json({ received: true });
}
