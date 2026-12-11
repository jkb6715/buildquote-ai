// Database helpers. DATABASE_URL is set in Vercel's environment variables, never in code.
import { neon } from '@neondatabase/serverless';
import { getStripe, subscriptionPeriodEnd } from './stripe.js';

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
    // Deleted proposals are hidden, not erased, so they still count toward the free limit.
    await sql`ALTER TABLE proposals ADD COLUMN IF NOT EXISTS deleted_at timestamptz`;
    await sql`CREATE INDEX IF NOT EXISTS proposals_user_created_idx
      ON proposals (user_id, created_at DESC)`;
    // Projects group several proposals (stages) for one multi-stage job.
    await sql`CREATE TABLE IF NOT EXISTS projects (
      id bigserial PRIMARY KEY,
      user_id text NOT NULL,
      name text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz
    )`;
    await sql`CREATE INDEX IF NOT EXISTS projects_user_idx ON projects (user_id)`;
    await sql`ALTER TABLE proposals ADD COLUMN IF NOT EXISTS project_id bigint`;
    await sql`ALTER TABLE proposals ADD COLUMN IF NOT EXISTS edited_at timestamptz`;
    await sql`CREATE TABLE IF NOT EXISTS purchases (
      user_id text PRIMARY KEY,
      plan text NOT NULL DEFAULT 'pro',
      stripe_session_id text UNIQUE,
      amount_cents integer,
      created_at timestamptz NOT NULL DEFAULT now()
    )`;
    // Monthly Pro: the Stripe subscription and the end of the period already paid for.
    // Older one-time purchases have no subscription and stay Pro.
    await sql`ALTER TABLE purchases ADD COLUMN IF NOT EXISTS subscription_id text`;
    await sql`ALTER TABLE purchases ADD COLUMN IF NOT EXISTS customer_id text`;
    await sql`ALTER TABLE purchases ADD COLUMN IF NOT EXISTS pro_until timestamptz`;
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
  const [purchase] = await sql`
    SELECT plan, created_at, subscription_id, customer_id, pro_until
    FROM purchases WHERE user_id = ${userId}`;
  const subscription = purchase?.subscription_id ? await currentSubscription(userId, purchase) : null;
  // Counts every proposal ever generated (including deleted ones) for the free limit.
  const [{ count, saved }] = await sql`
    SELECT count(*)::int AS count, count(*) FILTER (WHERE deleted_at IS NULL)::int AS saved
    FROM proposals WHERE user_id = ${userId}`;
  const oneTimePurchase = Boolean(purchase) && !purchase.subscription_id;
  const isPro = oneTimePurchase || Boolean(subscription?.active) || DEMO_EMAILS.has(String(user.email).toLowerCase());
  return {
    user,
    plan: isPro ? 'pro' : 'free',
    // How this account has Pro, so the app can say whether it renews.
    pro_source: !isPro ? null
      : subscription?.active ? 'subscription'
      : oneTimePurchase ? 'one_time'
      : 'demo',
    proposals_used: count,
    proposals_saved: saved,
    free_limit: FREE_PROPOSALS,
    free_remaining: isPro ? null : Math.max(0, FREE_PROPOSALS - count),
    subscription: subscription && {
      active: subscription.active,
      pro_until: subscription.pro_until,
      can_manage: Boolean(purchase.customer_id),
    },
  };
}

// Checks a subscription with Stripe only once the paid-for period has ended, so a
// renewal extends Pro and a cancellation ends it at the end of the month.
async function currentSubscription(userId, purchase) {
  const until = purchase.pro_until ? new Date(purchase.pro_until) : null;
  if (until && until > new Date()) return { active: true, pro_until: until };
  try {
    const sub = await getStripe().subscriptions.retrieve(purchase.subscription_id);
    const end = subscriptionPeriodEnd(sub);
    const active = ['active', 'trialing'].includes(sub.status) && end > new Date();
    await sql`UPDATE purchases SET pro_until = ${end} WHERE user_id = ${userId}`;
    return { active, pro_until: end };
  } catch (err) {
    console.error('subscription check failed:', err.message);
    return { active: false, pro_until: until };
  }
}

// Records a paid checkout. For subscriptions, also stores the subscription and how
// long Pro is paid for; a returning subscriber's row is updated.
export async function grantPro(userId, sessionId, amountCents, sub = {}) {
  await ensureSchema();
  await sql`
    INSERT INTO purchases (user_id, plan, stripe_session_id, amount_cents, subscription_id, customer_id, pro_until)
    VALUES (${userId}, 'pro', ${sessionId}, ${amountCents}, ${sub.subscriptionId ?? null}, ${sub.customerId ?? null}, ${sub.proUntil ?? null})
    ON CONFLICT (user_id) DO UPDATE SET
      stripe_session_id = EXCLUDED.stripe_session_id,
      amount_cents = EXCLUDED.amount_cents,
      subscription_id = EXCLUDED.subscription_id,
      customer_id = EXCLUDED.customer_id,
      pro_until = EXCLUDED.pro_until
    WHERE EXCLUDED.subscription_id IS NOT NULL`;
}

export const PROJECT_NAME_MAX = 80;

// Returns the project if it exists and belongs to the user, otherwise null.
export async function getOwnProject(userId, projectId) {
  if (!projectId) return null;
  const [project] = await sql`
    SELECT id, name FROM projects
    WHERE id = ${projectId} AND user_id = ${userId} AND deleted_at IS NULL`;
  return project ?? null;
}
