/**
 * Encryption for provider credentials stored in the database.
 * AES-256-GCM with a key derived from SESSION_SECRET, so database contents alone
 * are not enough to recover provider API keys.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { config } from '../config.js';
import { unavailable } from '../http/errors.js';

const SALT = 'rofi-provider-credentials-v1';
const VERSION = 'v1';

function key(): Buffer {
  if (!config.sessionSecret) {
    throw unavailable('SESSION_SECRET_MISSING', 'Cannot store provider credentials without SESSION_SECRET.');
  }
  return scryptSync(config.sessionSecret, SALT, 32);
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join(':');
}

export function decryptSecret(stored: string): string | null {
  try {
    const [version, ivPart, tagPart, dataPart] = stored.split(':');
    if (version !== VERSION || !ivPart || !tagPart || !dataPart) return null;
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(ivPart, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
    const plaintext = Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64url')), decipher.final()]);
    return plaintext.toString('utf8');
  } catch {
    return null;
  }
}

/** Never render a secret: show only whether one exists and a short fingerprint. */
export function secretFingerprint(plaintext: string): string {
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  return createHash('sha256').update(plaintext).digest('hex').slice(0, 8);
}
