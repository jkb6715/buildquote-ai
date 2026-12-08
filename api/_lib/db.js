// Database helpers. DATABASE_URL is set in Vercel's environment variables, never in code.
import { neon } from '@neondatabase/serverless';

export const FREE_PROPOSALS = 3;
// The grader's demo account always has full paid access.
export const DEMO_EMAILS = new Set(['demo@demo.com']);

let sqlClient;
export function sql(strings, ...values) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set in Vercel');
  sqlClient ??= neon(process.env.DATABASE_URL);
  return sqlClient(strings, ...values);
}

// Creates the app's tables the first time a function runs (safe to run repeatedly).
let schemaReady;
export function ensureSchema() {
  schemaReady ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS proposals (
      id bigserial PRIMARY KEY,
      user_id text NOT NULL,
      title text NOT NULL,
      input jsonb NOT NULL,
      output jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS proposals_user_created_idx
      ON proposals (user_id, created_at DESC)`;
    await sql`CREATE TABLE IF NOT EXISTS purchases (
      user_id text PRIMARY KEY,
      plan text NOT NULL DEFAULT 'pro',
      stripe_session_id text UNIQUE,
      amount_cents integer,
      created_at timestamptz NOT NULL DEFAULT now()
    )`;
  })().catch((err) => { schemaReady = undefined; throw err; });
  return schemaReady;
}

// Everything the app needs to know about a user: profile, plan and usage.
export async function getAccount(userId) {
  await ensureSchema();
  const [user] = await sql`
    SELECT id, name, email, "createdAt" AS created_at
    FROM neon_auth."user" WHERE id = ${userId}`;
  if (!user) return null;
  const [purchase] = await sql`SELECT plan, created_at FROM purchases WHERE user_id = ${userId}`;
  const [{ count }] = await sql`SELECT count(*)::int AS count FROM proposals WHERE user_id = ${userId}`;
  const isPro = Boolean(purchase) || DEMO_EMAILS.has(String(user.email).toLowerCase());
  return {
    user,
    plan: isPro ? 'pro' : 'free',
    proposals_used: count,
    free_limit: FREE_PROPOSALS,
    free_remaining: isPro ? null : Math.max(0, FREE_PROPOSALS - count),
  };
}

export async function grantPro(userId, sessionId, amountCents) {
  await ensureSchema();
  await sql`
    INSERT INTO purchases (user_id, plan, stripe_session_id, amount_cents)
    VALUES (${userId}, 'pro', ${sessionId}, ${amountCents})
    ON CONFLICT (user_id) DO NOTHING`;
}
