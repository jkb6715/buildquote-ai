// Small helpers shared by the API functions.
import { getUserId } from './auth.js';

export function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(body);
}

// Returns the user id, or sends a 401 and returns null.
export async function requireUser(req, res) {
  const userId = await getUserId(req.headers.authorization);
  if (!userId) send(res, 401, { error: 'Please sign in again.' });
  return userId;
}

export function siteOrigin(req) {
  const proto = req.headers['x-forwarded-proto'] || 'https';
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
}
