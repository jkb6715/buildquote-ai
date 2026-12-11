// GET /api/verify-checkout?session_id=...: after Stripe sends the user back,
// confirm with Stripe that this user really paid, then unlock Pro.
import { getAccount, grantPro } from './_lib/db.js';
import { requireUser, send } from './_lib/http.js';
import { getStripe, subscriptionDetails } from './_lib/stripe.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  const userId = await requireUser(req, res);
  if (!userId) return;

  const sessionId = String(req.query.session_id || '');
  if (!sessionId.startsWith('cs_')) return send(res, 400, { error: 'Missing checkout session.' });

  try {
    const session = await getStripe().checkout.sessions.retrieve(sessionId);
    if (session.client_reference_id !== userId) {
      return send(res, 403, { error: 'This payment belongs to a different account.' });
    }
    if (session.payment_status !== 'paid') {
      return send(res, 402, { error: 'Payment has not completed yet.' });
    }
    await grantPro(userId, session.id, session.amount_total, await subscriptionDetails(session));
    return send(res, 200, await getAccount(userId));
  } catch (err) {
    console.error('verify-checkout failed:', err);
    return send(res, 500, { error: 'Could not confirm the payment. Please refresh in a moment.' });
  }
}
