require('dotenv/config');
const { PrismaClient } = require('@prisma/client');
const { randomBytes, scrypt } = require('node:crypto');
const { promisify } = require('node:util');

const derive = promisify(scrypt);
const CLEARING_ID = '00000000-0000-4000-8000-000000000001';
const MARKET_ACCOUNT_ID = '2ca4f38a-c0ad-456d-bd3c-bfc62616e28c';
const id = (n) => `f1c0de00-2026-4000-8000-${n.toString(16).padStart(12, '0')}`;

async function hash(password) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt-v1:${salt}:${(await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 })).toString('hex')}`;
}

function configuredPassword(name) {
  const value = process.env[name];
  if (!value || value.length < 12 || value.length > 128) {
    throw new Error(`${name} is required and must contain 12 to 128 characters when DEMO_SEED=true`);
  }
  return value;
}

async function seed(db) {
  const [demoHash, adminHash, merchantHash] = await Promise.all([
    hash(configuredPassword('DEMO_USER_PASSWORD')),
    hash(configuredPassword('DEMO_ADMIN_PASSWORD')),
    hash(randomBytes(24).toString('hex')),
  ]);
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1::integer FROM pg_advisory_xact_lock(hashtextextended('fincore-demo-seed', 0))`;
    const user = await tx.user.upsert({
      where: { email: 'demo@fincore.test' }, update: {},
      create: { id: id(1), email: 'demo@fincore.test', name: 'Daniil Unkovsky', passwordHash: demoHash },
    });
    const admin = await tx.user.upsert({
      where: { email: 'admin@fincore.test' }, update: {},
      create: { id: id(2), email: 'admin@fincore.test', name: 'FinCore Admin', passwordHash: adminHash, role: 'ADMIN' },
    });
    const merchant = await tx.user.upsert({
      where: { email: 'marketplace@fincore.test' }, update: {},
      create: { id: id(3), email: 'marketplace@fincore.test', name: 'Demo Marketplace', passwordHash: merchantHash },
    });
    if (user.id !== id(1) || admin.id !== id(2) || merchant.id !== id(3)) {
      throw new Error('A demonstration email already belongs to an existing account');
    }
    const checking = id(11);
    const savings = id(12);
    for (const account of [
      { id: checking, name: 'Everyday', ownerId: user.id, createdAt: new Date('2024-01-01T00:00:00Z') },
      { id: savings, name: 'Savings', ownerId: user.id, createdAt: new Date('2024-01-02T00:00:00Z') },
      { id: MARKET_ACCOUNT_ID, name: 'Demo Marketplace', ownerId: merchant.id },
      { id: id(14), name: 'Admin Demo', ownerId: admin.id },
    ]) {
      await tx.account.upsert({ where: { id: account.id }, create: account, update: {} });
    }

    let newFixtures = 0;
    async function fixture({ index, from, to, amount, actorId = user.id, categoryId, description, date, status = 'COMPLETED' }) {
      const txId = id(index);
      if (await tx.financialTransaction.findUnique({ where: { id: txId }, select: { id: true } })) return;
      await tx.$queryRaw`
        SELECT "id" FROM "Account" WHERE "id" IN (${from}::uuid, ${to}::uuid)
        ORDER BY "id" FOR NO KEY UPDATE
      `;
      await tx.financialTransaction.create({
        data: {
          id: txId, actorId, sourceAccountId: from, targetAccountId: to, amountMinor: BigInt(amount),
          type: from === CLEARING_ID ? 'TOPUP' : 'TRANSFER', status,
          categoryId, description, createdAt: date, settledAt: status === 'PENDING' ? null : date,
        },
      });
      if (status === 'COMPLETED') {
        await tx.ledgerEntry.createMany({ data: [
          { transactionId: txId, accountId: from, deltaMinor: -BigInt(amount), createdAt: date },
          { transactionId: txId, accountId: to, deltaMinor: BigInt(amount), createdAt: date },
        ] });
      }
      await tx.auditLog.create({ data: { actorId, action: `DEMO_${status}`, entityId: txId, createdAt: date } });
      newFixtures++;
    }

    const now = new Date();
    const categories = [
      ['food', 'Groceries', 8750], ['transport', 'Transit pass', 7200], ['bills', 'Internet', 5900],
      ['leisure', 'Cinema & coffee', 4500], ['shopping', 'Home supplies', 14500], ['education', 'SQL course', 3900],
    ];
    for (let i = 5; i >= 0; i--) {
      const date = i === 0 ? now : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 12, 14));
      const index = 100 + i * 10;
      await fixture({ index, from: CLEARING_ID, to: checking, amount: 274000 + i * 3750, description: 'Demo income', date });
      await fixture({ index: index + 1, from: checking, to: savings, amount: 132500, description: 'Monthly savings', date });
      for (const [offset, [categoryId, description, amount]] of categories.entries()) {
        const adjustment = ((i + 1) * (offset + 2) % 11) * 370;
        await fixture({
          index: index + 2 + offset, from: checking, to: MARKET_ACCOUNT_ID,
          amount: amount + adjustment, categoryId, description, date,
        });
      }
    }
    await fixture({ index: 200, from: CLEARING_ID, to: checking, amount: 50000, description: 'Awaiting provider', date: now, status: 'PENDING' });
    await fixture({ index: 201, from: CLEARING_ID, to: checking, amount: 2500, description: 'Declined top-up', date: now, status: 'FAILED' });
    await fixture({ index: 202, from: CLEARING_ID, to: id(14), actorId: admin.id, amount: 250000, description: 'Admin demo funds', date: now });
    if (newFixtures) {
      for (const owner of [user, admin, merchant]) {
        await tx.user.update({ where: { id: owner.id }, data: { activityVersion: { increment: 1 } } });
      }
    }
  }, { maxWait: 5000, timeout: 30000 });
}

async function main() {
  if (process.env.DEMO_SEED !== 'true') {
    console.log('Demo fixtures disabled. Set DEMO_SEED=true to opt in.');
    return;
  }
  const db = new PrismaClient();
  try {
    await seed(db);
    console.log('FinCore demonstration fixtures ready.');
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
