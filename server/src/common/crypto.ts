import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const PASSWORD_FORMAT = 'scrypt-v1';
const WORK = { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 };

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, WORK, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export function sha256(value: string | Buffer) {
  return createHash('sha256').update(value).digest('hex');
}

export function hmac(secret: string, bytes: Buffer) {
  return createHmac('sha256', secret).update(bytes).digest('hex');
}

export function hexEquals(left: string, right: string) {
  if (!/^[a-f0-9]{64}$/.test(left) || !/^[a-f0-9]{64}$/.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
}

export async function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt);
  return `${PASSWORD_FORMAT}:${salt}:${key.toString('hex')}`;
}

export async function passwordMatches(password: string, encoded: string) {
  const [format, salt, digest] = encoded.split(':');
  if (format !== PASSWORD_FORMAT || !/^[a-f0-9]{32}$/.test(salt ?? '') || !/^[a-f0-9]{128}$/.test(digest ?? '')) return false;
  const key = await derive(password, salt);
  return timingSafeEqual(key, Buffer.from(digest, 'hex'));
}

export const DUMMY_PASSWORD_HASH = `${PASSWORD_FORMAT}:${'0'.repeat(32)}:${'0'.repeat(128)}`;
