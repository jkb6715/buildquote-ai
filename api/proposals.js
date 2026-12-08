// GET /api/proposals: list of the user's saved proposals.
// GET /api/proposals?id=123: one full proposal (only if it belongs to the user).
// PATCH /api/proposals?id=123 {project_id}: moves a proposal into a project (or out, with null).
// DELETE /api/proposals?id=123: deletes one of the user's own proposals.
import { ensureSchema, getOwnProject, sql } from './_lib/db.js';
import { requireUser, send } from './_lib/http.js';

export default async function handler(req, res) {
  if (!['GET', 'PATCH', 'DELETE'].includes(req.method)) return send(res, 405, { error: 'Method not allowed' });
  const userId = await requireUser(req, res);
  if (!userId) return;
  try {
    await ensureSchema();
    const id = Number(req.query.id);
    if (req.method === 'DELETE') {
      if (!id) return send(res, 400, { error: 'Missing proposal id.' });
      const deleted = await sql`
        UPDATE proposals SET deleted_at = now()
        WHERE id = ${id} AND user_id = ${userId} AND deleted_at IS NULL RETURNING id`;
      return deleted.length ? send(res, 200, { deleted: id }) : send(res, 404, { error: 'Not found' });
    }
    if (req.method === 'PATCH') {
      if (!id) return send(res, 400, { error: 'Missing proposal id.' });
      const projectId = req.body?.project_id ? Number(req.body.project_id) : null;
      if (projectId && !(await getOwnProject(userId, projectId))) {
        return send(res, 404, { error: 'Project not found.' });
      }
      const moved = await sql`
        UPDATE proposals SET project_id = ${projectId}
        WHERE id = ${id} AND user_id = ${userId} AND deleted_at IS NULL RETURNING id, project_id`;
      return moved.length ? send(res, 200, { proposal: moved[0] }) : send(res, 404, { error: 'Not found' });
    }
    if (id) {
      const [row] = await sql`
        SELECT id, title, input, output, project_id, created_at FROM proposals
        WHERE id = ${id} AND user_id = ${userId} AND deleted_at IS NULL`;
      return row ? send(res, 200, { proposal: row }) : send(res, 404, { error: 'Not found' });
    }
    const rows = await sql`
      SELECT id, title, project_id, created_at, output->'labor_estimate' AS labor
      FROM proposals
      WHERE user_id = ${userId} AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100`;
    return send(res, 200, { proposals: rows });
  } catch (err) {
    console.error('api/proposals failed:', err);
    return send(res, 500, { error: 'Database error' });
  }
}
