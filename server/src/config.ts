import 'dotenv/config';

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function secret(name: string) {
  const value = required(name);
  if (Buffer.byteLength(value) < 32) throw new Error(`${name} needs at least 32 bytes`);
  return value;
}

export function readConfig() {
  const accessSecret = secret('JWT_ACCESS_SECRET');
  const refreshSecret = secret('JWT_REFRESH_SECRET');
  const webhookSecret = secret('WEBHOOK_SECRET');
  if (new Set([accessSecret, refreshSecret, webhookSecret]).size !== 3) {
    throw new Error('JWT and webhook secrets must be distinct');
  }
  const port = Number(process.env.PORT ?? '3000');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  return {
    port,
    host: process.env.HOST ?? '0.0.0.0',
    databaseUrl: required('DATABASE_URL'),
    redisUrl: required('REDIS_URL'),
    redisNamespace: process.env.REDIS_NAMESPACE ?? 'fincore',
    corsOrigins: (process.env.CORS_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    trustProxy: process.env.TRUST_PROXY === 'true',
    accessSecret,
    refreshSecret,
    webhookSecret,
  };
}

export const CONFIG = Symbol('CONFIG');
export type Config = ReturnType<typeof readConfig>;
