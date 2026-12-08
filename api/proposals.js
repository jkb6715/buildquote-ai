// GET /api/proposals: list of the user's saved proposals.
// GET /api/proposals?id=123: one full proposal (only if it belongs to the user).
import { ensureSchema, sql } from './_lib/db.js';
import { requireUser, send } from './_lib/http.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  const userId = await requireUser(req, res);
  if (!userId) return;
  try {
    await ensureSchema();
    const id = Number(req.query.id);
    if (id) {
      const [row] = await sql`
        SELECT id, title, input, output, created_at FROM proposals
        WHERE id = ${id} AND user_id = ${userId}`;
      return row ? send(res, 200, { proposal: row }) : send(res, 404, { error: 'Not found' });
    }
    const rows = await sql`
      SELECT id, title, created_at FROM proposals
      WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 50`;
    return send(res, 200, { proposals: rows });
  } catch (err) {
    console.error('api/proposals failed:', err);
    return send(res, 500, { error: 'Database error' });
  }
}
