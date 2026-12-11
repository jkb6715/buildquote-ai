// POST /api/generate: turns a contractor's rough job notes into a scope of work,
// material checklist, labor estimate and customer-ready proposal, then saves it.
// ANTHROPIC_API_KEY is read from Vercel's environment variables, never from code.
import Anthropic from '@anthropic-ai/sdk';
import { ensureSchema, getAccount, getOwnProject, sql } from './_lib/db.js';
import { requireUser, send } from './_lib/http.js';

const MODEL = 'claude-opus-5-5';

const SYSTEM_PROMPT = `You are an experienced residential construction estimator who helps small contractors, carpenters and renovation businesses write clear, professional proposals.

The contractor will give you rough job notes, measurements and details. Turn them into a proposal they can review, edit and send to a homeowner.

Guidelines:
- Write for homeowners: plain language, no jargon without a short explanation.
- Organize the scope of work into logical phases in the order the work happens (prep and protection, demolition, rough work, install, finish, cleanup).
- Build the material checklist from the measurements given. Calculate quantities where the numbers allow, round up sensibly, and include a typical waste factor (usually 10-15% for sheet goods, flooring, trim and tile). Include the small consumables contractors often forget (fasteners, shims, adhesive, caulk, patching, protection materials). If a quantity can't be worked out from the notes, say what it depends on in the notes field instead of guessing.
- Give a realistic labor estimate as a range of hours for the stated crew. Base it on typical production rates for this kind of work.
- List assumptions you made and things that are excluded, so the contractor is protected from scope creep. Common exclusions: permits unless stated, hidden damage found during demolition, electrical or plumbing beyond what's described, painting unless stated.
- List the questions the contractor should confirm with the customer before finalizing the price.
- Never invent prices, brand names or details the contractor didn't give. Leave pricing for the contractor to fill in: in the proposal letter, write "[Your price]" where the total goes.
- If the job is one stage of a larger multi-stage project, the earlier stages will be listed. Cover only this stage's work: don't repeat scope, materials or labor already covered by an earlier stage, and mention in the summary and letter how this stage fits into the overall project. Use the measurements from earlier stages (room size, ceiling height and so on) unless this stage's notes change them; never assume different ones. The title should describe only this stage's work: don't put the project name or a stage number in it, because the app adds those.
- The proposal letter should be warm, confident and concise, addressed to the customer by name if one is given, signed with the business name if one is given (otherwise "[Your business name]"), and should summarize the work, timeline expectations and next steps.`;

const PROPOSAL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'title', 'summary', 'scope_of_work', 'materials', 'labor_estimate',
    'assumptions', 'exclusions', 'questions_for_customer', 'proposal_letter',
  ],
  properties: {
    title: { type: 'string', description: 'Short job title, e.g. "Kitchen cabinet install". No project name or stage number.' },
    summary: { type: 'string', description: 'Two or three sentence overview of the job for the customer' },
    scope_of_work: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['phase', 'tasks'],
        properties: {
          phase: { type: 'string' },
          tasks: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    materials: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['item', 'quantity', 'notes'],
        properties: {
          item: { type: 'string' },
          quantity: { type: 'string', description: 'Amount with units, e.g. "14 sheets" or "1 tube"' },
          notes: { type: 'string', description: 'How the quantity was worked out, or empty string' },
        },
      },
    },
    labor_estimate: {
      type: 'object',
      additionalProperties: false,
      required: ['crew_size', 'hours_low', 'hours_high', 'notes'],
      properties: {
        crew_size: { type: 'integer' },
        hours_low: { type: 'number' },
        hours_high: { type: 'number' },
        notes: { type: 'string' },
      },
    },
    assumptions: { type: 'array', items: { type: 'string' } },
    exclusions: { type: 'array', items: { type: 'string' } },
    questions_for_customer: { type: 'array', items: { type: 'string' } },
    proposal_letter: { type: 'string', description: 'Customer-ready proposal letter in plain text with line breaks' },
  },
};

const LIMITS = { job_type: 120, notes: 6000, measurements: 3000, customer_name: 120, business_name: 120 };

function cleanInput(body) {
  const input = {};
  for (const [key, max] of Object.entries(LIMITS)) {
    const value = typeof body?.[key] === 'string' ? body[key].trim() : '';
    if (value.length > max) throw new Error(`"${key.replace('_', ' ')}" is too long (max ${max} characters).`);
    input[key] = value;
  }
  if (input.notes.length < 15) throw new Error('Describe the job in a little more detail (at least a sentence).');
  return input;
}

// One earlier stage, with its measurements and every task, so the AI can avoid
// repeating work and keep dimensions consistent across stages.
function describeStage(stage, i) {
  const lines = [`Stage ${i + 1}: ${stage.title}`, `Summary: ${stage.summary}`];
  if (stage.measurements) lines.push(`Measurements given for that stage: ${stage.measurements}`);
  const phases = Array.isArray(stage.scope) ? stage.scope : [];
  if (phases.length) {
    lines.push('Work already included in that stage:');
    for (const ph of phases) lines.push(`- ${ph.phase}: ${(ph.tasks || []).join('; ')}`);
  }
  return lines.join('\n');
}

function buildPrompt(input, project, earlierStages) {
  const projectLines = project
    ? [
        `This is a stage of the multi-stage project "${project.name}".`,
        earlierStages.length
          ? `Earlier stages already proposed (their work is already covered, so don't repeat any of it):\n${earlierStages.map(describeStage).join('\n\n')}`
          : 'This is the first stage of the project.',
        '',
      ]
    : [];
  return [
    ...projectLines,
    `Job type: ${input.job_type || 'Not specified'}`,
    `Customer name: ${input.customer_name || 'Not given'}`,
    `Contractor business name: ${input.business_name || 'Not given'}`,
    '',
    'Job notes from the contractor:',
    input.notes,
    '',
    'Measurements and details:',
    input.measurements || 'None given',
  ].join('\n');
}

let client;

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  const userId = await requireUser(req, res);
  if (!userId) return;

  if (!process.env.ANTHROPIC_API_KEY) {
    return send(res, 500, { error: 'The AI key (ANTHROPIC_API_KEY) is not set in Vercel yet.' });
  }

  let input;
  try {
    input = cleanInput(req.body);
  } catch (err) {
    return send(res, 400, { error: err.message });
  }

  let account;
  try {
    account = await getAccount(userId);
  } catch (err) {
    console.error('generate: account lookup failed:', err);
    return send(res, 500, { error: 'Database error. Please try again.' });
  }
  if (!account) return send(res, 404, { error: 'Account not found' });
  if (account.plan !== 'pro' && account.free_remaining <= 0) {
    return send(res, 402, {
      error: `You've used your ${account.free_limit} free proposals. Upgrade to Pro for unlimited proposals.`,
      upgrade: true,
    });
  }

  // Optional: the project this proposal is a stage of.
  let project = null;
  let earlierStages = [];
  if (req.body?.project_id) {
    try {
      await ensureSchema();
      project = await getOwnProject(userId, Number(req.body.project_id));
      if (project) {
        earlierStages = await sql`
          SELECT title, output->>'summary' AS summary, output->'scope_of_work' AS scope,
                 input->>'measurements' AS measurements FROM proposals
          WHERE project_id = ${project.id} AND user_id = ${userId} AND deleted_at IS NULL
          ORDER BY created_at LIMIT 20`;
      }
    } catch (err) {
      console.error('generate: project lookup failed:', err);
      return send(res, 500, { error: 'Database error. Please try again.' });
    }
    if (!project) return send(res, 404, { error: 'That project no longer exists. Pick another one.' });
  }

  client ??= new Anthropic();
  let response;
  try {
    response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      // If Claude declines a request, the API retries it on a suitable fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: {
        effort: 'medium',
        format: { type: 'json_schema', schema: PROPOSAL_SCHEMA },
      },
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: buildPrompt(input, project, earlierStages) }],
    });
  } catch (err) {
    console.error('generate: Claude request failed:', err);
    if (err instanceof Anthropic.AuthenticationError) {
      return send(res, 500, { error: 'The AI key in Vercel was rejected. Check ANTHROPIC_API_KEY.' });
    }
    if (err instanceof Anthropic.RateLimitError) {
      return send(res, 429, { error: 'The AI service is busy. Please try again in a minute.' });
    }
    if (err instanceof Anthropic.APIError && err.status === 400 && /credit|billing/i.test(err.message)) {
      return send(res, 500, { error: 'The AI account is out of credits. Add funds in the Claude Console.' });
    }
    return send(res, 502, { error: 'The AI service had a problem. Please try again.' });
  }

  if (response.stop_reason === 'refusal') {
    return send(res, 422, { error: "The AI couldn't write a proposal for this request. Try rewording the job notes." });
  }
  if (response.stop_reason === 'max_tokens') {
    return send(res, 422, { error: 'That job description produced too long a proposal. Try splitting it into smaller jobs.' });
  }

  const text = response.content.find((block) => block.type === 'text')?.text;
  let output;
  try {
    output = JSON.parse(text);
  } catch {
    console.error('generate: response was not valid JSON', response.stop_reason);
    return send(res, 502, { error: 'The AI returned an unexpected answer. Please try again.' });
  }

  try {
    await ensureSchema();
    const [saved] = await sql`
      INSERT INTO proposals (user_id, title, input, output, project_id)
      VALUES (${userId}, ${output.title || input.job_type || 'Proposal'}, ${JSON.stringify(input)}::jsonb, ${JSON.stringify(output)}::jsonb, ${project?.id ?? null})
      RETURNING id, title, project_id, created_at`;
    return send(res, 200, { proposal: { ...saved, input, output } });
  } catch (err) {
    console.error('generate: saving failed:', err);
    // Still give the user their proposal even if saving failed.
    return send(res, 200, { proposal: { id: null, title: output.title, input, output, project_id: null }, warning: 'Proposal was not saved.' });
  }
}
