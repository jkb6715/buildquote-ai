// POST /api/billing-portal: opens Stripe's customer portal, where a subscriber can
// cancel, change their card or see invoices.
import { sql } from './_lib/db.js';
import { requireUser, send, siteOrigin } from './_lib/http.js';
import { getStripe } from './_lib/stripe.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  const userId = await requireUser(req, res);
  if (!userId) return;
  try {
    const [row] = await sql`SELECT customer_id FROM purchases WHERE user_id = ${userId}`;
    if (!row?.customer_id) return send(res, 404, { error: 'No subscription found for this account.' });
    const portal = await getStripe().billingPortal.sessions.create({
      customer: row.customer_id,
      return_url: `${siteOrigin(req)}/account.html`,
    });
    return send(res, 200, { url: portal.url });
  } catch (err) {
    console.error('billing-portal failed:', err);
    const notSetUp = /configuration/i.test(err.message);
    return send(res, 500, {
      error: notSetUp
        ? 'Subscription management is not set up yet in Stripe (Settings → Billing → Customer portal).'
        : 'Could not open subscription management. Please try again.',
    });
  }
}
