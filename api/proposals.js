// GET /api/proposals: list of the user's saved proposals.
// GET /api/proposals?id=123: one full proposal (only if it belongs to the user).
// PATCH /api/proposals?id=123 {project_id}: moves a proposal into a project (or out, with null).
// PATCH /api/proposals?id=123 {output}: saves the user's edits to a proposal.
// DELETE /api/proposals?id=123: deletes one of the user's own proposals.
import { ensureSchema, getOwnProject, sql } from './_lib/db.js';
import { requireUser, send } from './_lib/http.js';

// ---- Checking an edited proposal before saving it ----
class EditError extends Error {}
function text(value, max, label, required = false) {
  if (value == null) value = '';
  if (typeof value !== 'string') throw new EditError(`${label} must be text.`);
  value = value.trim();
  if (required && !value) throw new EditError(`${label} can't be empty.`);
  if (value.length > max) throw new EditError(`${label} is too long (max ${max} characters).`);
  return value;
}
function lines(value, maxItems, maxLength, label) {
  if (!Array.isArray(value)) throw new EditError(`${label} must be a list.`);
  if (value.length > maxItems) throw new EditError(`${label} can have at most ${maxItems} items.`);
  return value.map((v) => text(v, maxLength, label)).filter(Boolean);
}
function number(value, min, max, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) throw new EditError(`${label} must be a number from ${min} to ${max}.`);
  return n;
}
function cleanOutput(o) {
  if (!o || typeof o !== 'object') throw new EditError('Nothing to save.');
  if (!Array.isArray(o.scope_of_work) || o.scope_of_work.length > 40) throw new EditError('Scope of work must be a list of up to 40 phases.');
  if (!Array.isArray(o.materials) || o.materials.length > 200) throw new EditError('Materials must be a list of up to 200 items.');
  const l = o.labor_estimate ?? {};
  let low = number(l.hours_low, 0, 100000, 'Low labor hours');
  let high = number(l.hours_high, 0, 100000, 'High labor hours');
  if (low > high) [low, high] = [high, low];
  return {
    title: text(o.title, 200, 'Title', true),
    summary: text(o.summary, 3000, 'Summary'),
    scope_of_work: o.scope_of_work
      .map((ph) => ({ phase: text(ph?.phase, 200, 'Phase name'), tasks: lines(ph?.tasks ?? [], 80, 1000, 'Tasks') }))
      .filter((ph) => ph.phase || ph.tasks.length)
      .map((ph) => ({ ...ph, phase: ph.phase || 'Work' })),
    materials: o.materials
      .map((m) => ({ item: text(m?.item, 300, 'Material'), quantity: text(m?.quantity, 100, 'Quantity'), notes: text(m?.notes, 1000, 'Material notes') }))
      .filter((m) => m.item),
    labor_estimate: {
      crew_size: Math.round(number(l.crew_size, 1, 100, 'Crew size')),
      hours_low: low,
      hours_high: high,
      notes: text(l.notes, 3000, 'Labor notes'),
    },
    assumptions: lines(o.assumptions ?? [], 80, 1000, 'Assumptions'),
    exclusions: lines(o.exclusions ?? [], 80, 1000, 'Exclusions'),
    questions_for_customer: lines(o.questions_for_customer ?? [], 80, 1000, 'Questions'),
    proposal_letter: text(o.proposal_letter, 20000, 'Proposal letter'),
  };
}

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
    if (req.method === 'PATCH' && req.body?.output) {
      if (!id) return send(res, 400, { error: 'Missing proposal id.' });
      let output;
      try { output = cleanOutput(req.body.output); } catch (err) {
        if (err instanceof EditError) return send(res, 400, { error: err.message });
        throw err;
      }
      const [row] = await sql`
        UPDATE proposals SET output = ${JSON.stringify(output)}::jsonb, title = ${output.title}, edited_at = now()
        WHERE id = ${id} AND user_id = ${userId} AND deleted_at IS NULL
        RETURNING id, title, input, output, project_id, created_at, edited_at`;
      return row ? send(res, 200, { proposal: row }) : send(res, 404, { error: 'Not found' });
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
        SELECT id, title, input, output, project_id, created_at, edited_at FROM proposals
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
