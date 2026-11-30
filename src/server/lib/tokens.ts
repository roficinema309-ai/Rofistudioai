/** Opaque session tokens: the raw token goes to the client cookie, only its hash is stored. */
import { createHash, randomBytes } from 'node:crypto';

export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function generateIdempotencyKey(prefix: string): string {
  return `${prefix}_${randomBytes(12).toString('base64url')}`;
}
