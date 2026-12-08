// Verifies the Neon Auth token the browser sends as "Authorization: Bearer <token>".
import { createRemoteJWKSet, jwtVerify } from 'jose';

export const AUTH_URL =
  'https://ep-snowy-glitter-bec8wytu.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth';
const JWKS = createRemoteJWKSet(new URL(`${AUTH_URL}/.well-known/jwks.json`));

// Returns the signed-in user's id, or null if the token is missing, forged or expired.
export async function getUserId(authorizationHeader) {
  const header = authorizationHeader || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, JWKS);
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}
