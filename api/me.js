// GET /api/me: the signed-in user's profile, plan and remaining free proposals.
import { getAccount } from './_lib/db.js';
import { requireUser, send } from './_lib/http.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  const userId = await requireUser(req, res);
  if (!userId) return;
  try {
    const account = await getAccount(userId);
    if (!account) return send(res, 404, { error: 'Account not found' });
    return send(res, 200, account);
  } catch (err) {
    console.error('api/me failed:', err);
    return send(res, 500, { error: err.message.includes('DATABASE_URL') ? err.message : 'Database error' });
  }
}
