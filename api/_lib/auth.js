// Works out which user is calling, from the "Authorization: Bearer <token>" header.
// Accepts either a signed JWT from Neon Auth (checked against Neon's public keys)
// or a Neon Auth session token (checked against the neon_auth.session table).
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { sql } from './db.js';

export const AUTH_URL =
  'https://ep-snowy-glitter-bec8wytu.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth';
const JWKS = createRemoteJWKSet(new URL(`${AUTH_URL}/.well-known/jwks.json`));

const looksLikeJwt = (token) => token.split('.').length === 3;

// Returns the signed-in user's id, or null if the token is missing, forged or expired.
export async function getUserId(authorizationHeader) {
  const header = authorizationHeader || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token || token.length > 4096) return null;

  if (looksLikeJwt(token)) {
    try {
      const { payload } = await jwtVerify(token, JWKS);
      return typeof payload.sub === 'string' ? payload.sub : null;
    } catch {
      return null;
    }
  }

  try {
    const [row] = await sql`
      SELECT "userId" AS user_id FROM neon_auth.session
      WHERE token = ${token} AND "expiresAt" > now()`;
    return row?.user_id ?? null;
  } catch (err) {
    console.error('session lookup failed:', err.message);
    return null;
  }
}
