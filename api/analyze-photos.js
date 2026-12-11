// POST /api/analyze-photos: Claude looks at job-site photos and reports what it can see
// (existing materials, condition and damage, outlets, fixtures, things to check).
// The app adds the result to the job notes, where the contractor can edit it before
// generating the proposal. Photos are not stored.
import Anthropic from '@anthropic-ai/sdk';
import { requireUser, send } from './_lib/http.js';

const MODEL = 'claude-opus-5-5';
const MAX_PHOTOS = 4;
const MAX_PHOTO_BYTES = 1_000_000; // per photo, after the browser shrinks it
const MEDIA_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const SYSTEM_PROMPT = `You are an experienced residential contractor doing a walkthrough from photos a contractor took on site. Report what is visible that matters for scoping and estimating the job.

Rules:
- Only report what you can actually see. If something is unclear, say it is unclear and what the contractor should check in person.
- Do not guess exact measurements. You may describe rough relative sizes ("about a 3-foot wide window") only when an obvious reference is in view, and say it is approximate.
- Note existing materials and finishes, visible damage or wear (water stains, rot, cracks, mold-like staining, sagging, rust), electrical items (outlets, switches, fixtures, panels), plumbing fixtures, HVAC items (vents, ducts, radiators), and anything that could change the scope or cost (likely asbestos-era materials, lead-paint era trim, tight access, items to protect or remove).
- Write short, plain items a contractor can paste into job notes.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['room', 'observations', 'check_on_site'],
  properties: {
    room: { type: 'string', description: 'What space the photos show, e.g. "Small bathroom" or "Kitchen"' },
    observations: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['category', 'detail'],
        properties: {
          category: {
            type: 'string',
            enum: ['Existing materials', 'Condition and damage', 'Electrical', 'Plumbing', 'HVAC', 'Access and protection', 'Other'],
          },
          detail: { type: 'string' },
        },
      },
    },
    check_on_site: { type: 'array', items: { type: 'string' }, description: 'Things the photos could not confirm' },
  },
};

let client;

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  const userId = await requireUser(req, res);
  if (!userId) return;
  if (!process.env.ANTHROPIC_API_KEY) {
    return send(res, 500, { error: 'The AI key (ANTHROPIC_API_KEY) is not set in Vercel yet.' });
  }

  const photos = Array.isArray(req.body?.photos) ? req.body.photos : [];
  if (!photos.length) return send(res, 400, { error: 'Add at least one photo.' });
  if (photos.length > MAX_PHOTOS) return send(res, 400, { error: `Up to ${MAX_PHOTOS} photos at a time.` });

  const images = [];
  for (const p of photos) {
    const mediaType = p?.media_type;
    const data = typeof p?.data === 'string' ? p.data : '';
    if (!MEDIA_TYPES.has(mediaType) || !data || !/^[A-Za-z0-9+/=]+$/.test(data)) {
      return send(res, 400, { error: 'One of the photos could not be read. Use JPG, PNG or WebP.' });
    }
    if (data.length * 0.75 > MAX_PHOTO_BYTES) return send(res, 400, { error: 'One of the photos is too large.' });
    images.push({ type: 'image', source: { type: 'base64', media_type: mediaType, data } });
  }

  const jobType = typeof req.body?.job_type === 'string' ? req.body.job_type.trim().slice(0, 120) : '';
  const text = `${images.length === 1 ? 'This photo is' : `These ${images.length} photos are`} from a job site${jobType ? ` for this job: ${jobType}` : ''}. What do you see that matters for scoping and estimating the work?`;

  client ??= new Anthropic();
  let response;
  try {
    response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: [...images, { type: 'text', text }] }],
    });
  } catch (err) {
    console.error('analyze-photos: Claude request failed:', err);
    if (err instanceof Anthropic.RateLimitError) {
      return send(res, 429, { error: 'The AI service is busy. Please try again in a minute.' });
    }
    if (err instanceof Anthropic.APIError && err.status === 400) {
      return send(res, 400, { error: 'The AI could not read those photos. Try different ones.' });
    }
    return send(res, 502, { error: 'The AI service had a problem. Please try again.' });
  }

  if (response.stop_reason === 'refusal') {
    return send(res, 422, { error: "The AI couldn't analyze these photos. Try different ones." });
  }
  try {
    const result = JSON.parse(response.content.find((b) => b.type === 'text')?.text);
    return send(res, 200, { analysis: result });
  } catch {
    return send(res, 502, { error: 'The AI returned an unexpected answer. Please try again.' });
  }
}
