// Roberto C Kakui
// Minimal HS256 JWT built on node:crypto (no extra dependency).
import { createHmac, timingSafeEqual } from 'node:crypto';

export const TOKEN_TTL_SECONDS = 8 * 60 * 60;

function secret(): string {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32) {
    throw new Error('JWT_SECRET must be set and have at least 32 characters');
  }
  return value;
}

function sign(data: string): Buffer {
  return createHmac('sha256', secret()).update(data).digest();
}

export function signToken(userId: string, now = Math.floor(Date.now() / 1000)): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, iat: now, exp: now + TOKEN_TTL_SECONDS }),
  ).toString('base64url');
  const signature = sign(`${header}.${payload}`).toString('base64url');
  return `${header}.${payload}.${signature}`;
}

/** Returns the user id when the token is valid and not expired, otherwise null. */
export function verifyToken(token: string, now = Math.floor(Date.now() / 1000)): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;

  let headerClaims: { alg?: unknown };
  let claims: { sub?: unknown; exp?: unknown };
  try {
    headerClaims = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (headerClaims.alg !== 'HS256') return null;

  const expected = sign(`${header}.${payload}`);
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  if (typeof claims.sub !== 'string' || typeof claims.exp !== 'number') return null;
  if (claims.exp <= now) return null;
  return claims.sub;
}
