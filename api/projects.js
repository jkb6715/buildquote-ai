// GET /api/projects: the user's projects.
// POST /api/projects {name}: creates a project.
// PATCH /api/projects?id=1 {name}: renames a project.
// DELETE /api/projects?id=1: deletes a project. Its proposals are kept and become unassigned.
import { ensureSchema, getOwnProject, PROJECT_NAME_MAX, sql } from './_lib/db.js';
import { requireUser, send } from './_lib/http.js';

function cleanName(body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!name) throw new Error('Give the project a name.');
  if (name.length > PROJECT_NAME_MAX) throw new Error(`Project names can be up to ${PROJECT_NAME_MAX} characters.`);
  return name;
}

export default async function handler(req, res) {
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(req.method)) return send(res, 405, { error: 'Method not allowed' });
  const userId = await requireUser(req, res);
  if (!userId) return;
  try {
    await ensureSchema();

    if (req.method === 'GET') {
      const projects = await sql`
        SELECT id, name, created_at FROM projects
        WHERE user_id = ${userId} AND deleted_at IS NULL ORDER BY created_at DESC`;
      return send(res, 200, { projects });
    }

    if (req.method === 'POST') {
      let name;
      try { name = cleanName(req.body); } catch (err) { return send(res, 400, { error: err.message }); }
      const [project] = await sql`
        INSERT INTO projects (user_id, name) VALUES (${userId}, ${name})
        RETURNING id, name, created_at`;
      return send(res, 201, { project });
    }

    const id = Number(req.query.id);
    if (!id || !(await getOwnProject(userId, id))) return send(res, 404, { error: 'Project not found.' });

    if (req.method === 'PATCH') {
      let name;
      try { name = cleanName(req.body); } catch (err) { return send(res, 400, { error: err.message }); }
      const [project] = await sql`
        UPDATE projects SET name = ${name} WHERE id = ${id} AND user_id = ${userId}
        RETURNING id, name, created_at`;
      return send(res, 200, { project });
    }

    // DELETE: hide the project and move its proposals back to "Other proposals".
    await sql`UPDATE proposals SET project_id = NULL WHERE project_id = ${id} AND user_id = ${userId}`;
    await sql`UPDATE projects SET deleted_at = now() WHERE id = ${id} AND user_id = ${userId}`;
    return send(res, 200, { deleted: id });
  } catch (err) {
    console.error('api/projects failed:', err);
    return send(res, 500, { error: 'Database error' });
  }
}
