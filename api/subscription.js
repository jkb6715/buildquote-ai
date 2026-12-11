// GET /api/subscription: the signed-in user's monthly subscription, read live from
// Stripe, so the account page shows a renewal or a cancellation right away.
import { sql } from './_lib/db.js';
import { requireUser, send } from './_lib/http.js';
import { getStripe, subscriptionPeriodEnd } from './_lib/stripe.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  const userId = await requireUser(req, res);
  if (!userId) return;
  try {
    const [row] = await sql`SELECT subscription_id FROM purchases WHERE user_id = ${userId}`;
    if (!row?.subscription_id) return send(res, 200, { subscription: null });
    const sub = await getStripe().subscriptions.retrieve(row.subscription_id);
    const periodEnd = subscriptionPeriodEnd(sub);
    // The portal may cancel "at period end" or set a cancel date; treat both as cancelling.
    const cancelAt = sub.cancel_at ? new Date(sub.cancel_at * 1000) : null;
    const cancelling = Boolean(sub.cancel_at_period_end || cancelAt);
    const active = ['active', 'trialing'].includes(sub.status) && periodEnd > new Date();
    const price = sub.items?.data?.[0]?.price;
    const endsAt = cancelling ? (cancelAt ?? periodEnd) : periodEnd;
    await sql`UPDATE purchases SET pro_until = ${active ? endsAt : periodEnd} WHERE user_id = ${userId}`;
    return send(res, 200, {
      subscription: {
        status: sub.status,
        active,
        cancelling,
        renews_at: active && !cancelling ? periodEnd : null,
        ends_at: cancelling || !active ? endsAt : null,
        amount_cents: price?.unit_amount ?? null,
        interval: price?.recurring?.interval ?? 'month',
      },
    });
  } catch (err) {
    console.error('subscription lookup failed:', err);
    return send(res, 500, { error: 'Could not load your subscription details.' });
  }
}
