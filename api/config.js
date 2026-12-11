// GET /api/config: public settings the pages show, such as the Pro price.
import { send } from './_lib/http.js';
import { PRO_PRICE_CENTS } from './_lib/stripe.js';

export default function handler(req, res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  return send(res, 200, { pro_price_cents: PRO_PRICE_CENTS });
}
