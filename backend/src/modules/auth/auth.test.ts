// Roberto C Kakui
import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password.js';
import { signToken, verifyToken } from './token.js';

describe('password hashing', () => {
  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await hashPassword('correct-horse-battery');
    expect(await verifyPassword('correct-horse-battery', hash)).toBe(true);
    expect(await verifyPassword('wrong-password-1', hash)).toBe(false);
  });

  it('uses a different salt every time, so equal passwords get different hashes', async () => {
    const a = await hashPassword('same-password-1');
    const b = await hashPassword('same-password-1');
    expect(a).not.toBe(b);
  });

  it('rejects passwords shorter than 8 characters', async () => {
    await expect(hashPassword('short')).rejects.toThrow('at least 8 characters');
  });

  it('returns false for a malformed stored value instead of throwing', async () => {
    expect(await verifyPassword('anything-1', 'not-a-hash')).toBe(false);
  });
});

describe('JWT', () => {
  const now = 1_800_000_000;

  it('returns the user id for a valid token', () => {
    const token = signToken('user-123', now);
    expect(verifyToken(token, now + 60)).toBe('user-123');
  });

  it('rejects an expired token', () => {
    const token = signToken('user-123', now);
    expect(verifyToken(token, now + 8 * 60 * 60 + 1)).toBeNull();
  });

  it('rejects a token whose payload was changed', () => {
    const [header, , signature] = signToken('user-123', now).split('.');
    const forgedPayload = Buffer.from(JSON.stringify({ sub: 'admin-999', iat: now, exp: now + 3600 })).toString(
      'base64url',
    );
    expect(verifyToken(`${header}.${forgedPayload}.${signature}`, now + 1)).toBeNull();
  });

  it('rejects a token with a different algorithm (alg "none")', () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ sub: 'user-123', exp: now + 3600 })).toString('base64url');
    expect(verifyToken(`${header}.${payload}.`, now + 1)).toBeNull();
  });

  it('rejects garbage input', () => {
    expect(verifyToken('not.a.token', now)).toBeNull();
    expect(verifyToken('', now)).toBeNull();
  });
});
