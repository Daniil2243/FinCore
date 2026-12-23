import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.FINCORE_PLAYWRIGHT_PATH ?? 'playwright');
const webDirectory = fileURLToPath(new URL('../', import.meta.url));
const output = fileURLToPath(new URL('../../docs/media/', import.meta.url));
const origin = process.env.FINCORE_DEMO_URL ?? 'http://127.0.0.1:8080';
const signInOnly = process.argv.includes('--sign-in-only');
const record = process.argv.includes('--record');
const startPreview = process.argv.includes('--start-preview');
const timeout = 12_000;
const holdFrame = (duration) => record ? delay(duration) : Promise.resolve();

if (record && signInOnly) throw new Error('Demo recording requires the running backend.');
const demoEmail = process.env.FINCORE_DEMO_EMAIL ?? 'demo@fincore.test';
const demoPassword = process.env.DEMO_USER_PASSWORD;
if (!signInOnly && !demoPassword) throw new Error('Set DEMO_USER_PASSWORD for your locally seeded account.');
await mkdir(output, { recursive: true });

const preview = startPreview
  ? spawn(process.execPath, ['scripts/dev.mjs', '--preview'], { cwd: webDirectory, stdio: 'inherit', windowsHide: true })
  : undefined;

async function checkUrl(path, attempts = 25) {
  let lastStatus;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(2000) });
      if (response.ok) return response;
      lastStatus = response.status;
    } catch { /* Wait for the server to become ready. */ }
    await delay(300);
  }
  throw new Error('FinCore is unavailable at ' + path + (lastStatus ? ' (HTTP ' + lastStatus + ')' : '') + '.');
}

async function signIn(page, email, password) {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'Overview', exact: true }).waitFor({ timeout });
  await page.getByRole('heading', { name: 'Cash flow', exact: true }).waitFor({ timeout });
  await page.getByText('Total balance', { exact: true }).waitFor({ timeout });
}

let browser;
try {
  await checkUrl('/');
  if (!signInOnly) {
    const health = await (await checkUrl('/api/health')).json();
    if (health.status !== 'ok' || health.database !== 'up' || health.redis !== 'up') throw new Error('PostgreSQL and Redis must be healthy before capturing the demo.');
  }
  browser = await chromium.launch({
    ...(process.env.FINCORE_BROWSER_PATH ? { executablePath: process.env.FINCORE_BROWSER_PATH } : {}),
    headless: true,
  });

  const desktop = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    ...(record ? { recordVideo: { dir: output, size: { width: 1440, height: 960 } } } : {}),
  });
  const page = await desktop.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(origin, { waitUntil: 'networkidle', timeout });
  await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor({ timeout });

  if (signInOnly) {
    // Show the intact sign-in form after verifying the registration switch.
    await page.getByRole('button', { name: 'Create an account', exact: true }).click();
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  }
  await page.screenshot({ path: output + 'sign-in.png' });
  if (!signInOnly) {
    await holdFrame(2000);
    await signIn(page, demoEmail, demoPassword);
    await page.getByRole('heading', { name: 'Recent activity', exact: true }).waitFor({ timeout });
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: output + 'dashboard.png' });
    await holdFrame(4200);

    await page.getByRole('button', { name: 'New transfer', exact: true }).click();
    const destination = page.getByLabel('To account', { exact: true });
    const target = await destination.locator('option').nth(1).getAttribute('value');
    if (!target) throw new Error('Seed the demo user with two accounts before recording.');
    await destination.selectOption(target);
    await page.getByLabel('Amount in USD', { exact: true }).fill('12.00');
    await page.getByLabel('Memo', { exact: false }).fill('FinCore demo transfer');
    await page.screenshot({ path: output + 'transfer.png' });
    await holdFrame(3400);
    await page.getByRole('button', { name: 'Send transfer', exact: true }).click();
    await page.getByText('Transfer complete.', { exact: true }).waitFor({ timeout });
    await holdFrame(1800);

    await page.getByRole('link', { name: 'Transactions', exact: true }).click();
    await page.getByLabel('Search transactions', { exact: true }).fill('FinCore demo transfer');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByText('FinCore demo transfer', { exact: true }).first().waitFor({ timeout });
    await holdFrame(3900);

    await page.getByRole('link', { name: 'Overview', exact: true }).click();
    await page.getByRole('button', { name: 'Add funds', exact: true }).click();
    await page.getByLabel('Amount in USD', { exact: true }).fill('25.00');
    await page.getByRole('button', { name: 'Create demo deposit', exact: true }).click();
    const approve = page.getByRole('button', { name: 'Simulate approval', exact: true });
    await approve.waitFor({ timeout });
    await holdFrame(2800);
    await approve.click();
    await page.getByText('Demo payment completed and balance updated.', { exact: true }).waitFor({ timeout });
    await holdFrame(2800);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.waitForLoadState('networkidle');
    await holdFrame(1800);

    if (process.env.DEMO_ADMIN_PASSWORD) {
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      await signIn(page, 'admin@fincore.test', process.env.DEMO_ADMIN_PASSWORD);
      await page.getByRole('link', { name: 'Administration', exact: true }).click();
      await page.getByRole('button', { name: 'Audit log', exact: true }).click();
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: output + 'admin-audit.png' });
      await holdFrame(4200);
    }
  }
  if (pageErrors.length) throw new Error('Browser runtime errors: ' + pageErrors.join(' '));
  const video = page.video();
  await desktop.close();
  if (video) {
    await video.saveAs(output + 'demo.webm');
    await video.delete();
  }

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const phone = await mobile.newPage();
  await phone.goto(origin, { waitUntil: 'networkidle', timeout });
  if (signInOnly) {
    await phone.getByRole('button', { name: 'Create an account', exact: true }).click();
    await phone.screenshot({ path: output + 'register-mobile.png' });
  } else {
    await signIn(phone, demoEmail, demoPassword);
    await phone.waitForLoadState('networkidle');
    await phone.screenshot({ path: output + 'dashboard-mobile.png' });
    await phone.getByRole('button', { name: 'Open navigation' }).click();
    await phone.getByRole('link', { name: 'Transactions', exact: true }).click();
    await phone.getByRole('heading', { name: 'Transactions', exact: true }).waitFor({ timeout });
    const viewport = await phone.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: document.documentElement.clientWidth }));
    if (viewport.scroll > viewport.width) throw new Error('The mobile layout scrolls horizontally.');
  }
  await mobile.close();
  console.log('Captured FinCore screenshots in ' + output);
} finally {
  await browser?.close();
  preview?.kill();
}
