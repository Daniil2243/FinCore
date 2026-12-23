import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const secret = () => randomBytes(32).toString('base64url');
const target = new URL('../.env', import.meta.url);
const env = [
  'POSTGRES_PASSWORD=' + secret(),
  'JWT_ACCESS_SECRET=' + secret(),
  'JWT_REFRESH_SECRET=' + secret(),
  'WEBHOOK_SECRET=' + secret(),
  'DEMO_SEED=true',
  'DEMO_USER_PASSWORD=FinCoreDemo2026!',
  'DEMO_ADMIN_PASSWORD=FinCoreAdmin2026!',
  '',
].join('\n');

try {
  await writeFile(target, env, { flag: 'wx', mode: 0o600 });
  console.log('Created .env with fresh secrets for the local demo.');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('An existing .env was preserved.');
}
