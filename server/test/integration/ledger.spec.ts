import { randomUUID } from 'node:crypto';
import { NotFoundException, UnprocessableEntityException, ConflictException } from '@nestjs/common';
import { readConfig } from '../../src/config';
import { Database } from '../../src/infra/infra.module';
import { LedgerService } from '../../src/ledger/ledger.service';
import { balances, createUser, fundAccount } from '../fixtures';

describe('PostgreSQL ledger and concurrency', () => {
  let db: Database;
  let ledger: LedgerService;
  let ownerId: string;
  let peerId: string;
  let sourceAccountId: string;
  let targetAccountId: string;

  const transfer = (amountMinor: string) => ({ sourceAccountId, targetAccountId, amountMinor });

  beforeAll(async () => {
    db = new Database(readConfig());
    await db.$connect();
    ledger = new LedgerService(db);
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  beforeEach(async () => {
    const [owner, peer] = await Promise.all([createUser(db), createUser(db)]);
    ownerId = owner.id;
    peerId = peer.id;
    const [source, target] = await Promise.all([
      db.account.create({ data: { ownerId, name: 'Source' } }),
      db.account.create({ data: { ownerId: peerId, name: 'Target' } }),
    ]);
    sourceAccountId = source.id;
    targetAccountId = target.id;
    await fundAccount(db, ownerId, sourceAccountId, 10000n);
  });

  it('commits equal and opposite entries and updates both balances', async () => {
    const operation = await ledger.transfer(ownerId, randomUUID(), transfer('1999'));
    expect(operation).toMatchObject({ amountMinor: '1999', status: 'COMPLETED', direction: 'OUT' });
    expect(await balances(db, sourceAccountId, targetAccountId)).toEqual([8001n, 1999n]);
    const entries = await db.ledgerEntry.findMany({ where: { transactionId: operation.id }, orderBy: { deltaMinor: 'asc' } });
    expect(entries.map(({ accountId, deltaMinor }) => [accountId, deltaMinor])).toEqual([
      [sourceAccountId, -1999n], [targetAccountId, 1999n],
    ]);
    expect(await db.auditLog.count({ where: { action: 'TRANSFER_COMPLETED', entityId: operation.id } })).toBe(1);
  });

  it('rejects insufficient funds and leaves balances and history unchanged', async () => {
    await expect(ledger.transfer(ownerId, randomUUID(), transfer('10001'))).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(await balances(db, sourceAccountId, targetAccountId)).toEqual([10000n, 0n]);
    expect(await db.financialTransaction.count({ where: { actorId: ownerId, type: 'TRANSFER' } })).toBe(0);
  });

  it('rejects access to another owner’s source account', async () => {
    await expect(ledger.transfer(peerId, randomUUID(), transfer('20'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns the same transaction for two concurrent identical requests', async () => {
    const key = randomUUID();
    const [a, b] = await Promise.all([
      ledger.transfer(ownerId, key, transfer('9500')),
      ledger.transfer(ownerId, key, transfer('9500')),
    ]);
    expect(a.id).toBe(b.id);
    expect(await balances(db, sourceAccountId, targetAccountId)).toEqual([500n, 9500n]);
    expect(await db.ledgerEntry.count({ where: { transactionId: a.id } })).toBe(2);
    expect(await db.auditLog.count({ where: { entityId: a.id } })).toBe(1);
  });

  it('rejects different parameters for an existing idempotency key', async () => {
    const key = randomUUID();
    await ledger.transfer(ownerId, key, transfer('500'));
    await expect(ledger.transfer(ownerId, key, transfer('501'))).rejects.toBeInstanceOf(ConflictException);
    expect(await balances(db, sourceAccountId, targetAccountId)).toEqual([9500n, 500n]);
  });

  it('prevents double spending across distinct concurrent requests', async () => {
    const result = await Promise.allSettled([
      ledger.transfer(ownerId, randomUUID(), transfer('7500')),
      ledger.transfer(ownerId, randomUUID(), transfer('7500')),
    ]);
    expect(result.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    const rejected = result.find((item) => item.status === 'rejected');
    expect(rejected?.reason).toBeInstanceOf(UnprocessableEntityException);
    expect(await balances(db, sourceAccountId, targetAccountId)).toEqual([2500n, 7500n]);
  });

  it('completes opposite transfers under concurrent row locking', async () => {
    await fundAccount(db, peerId, targetAccountId, 10000n);
    await Promise.all([
      ledger.transfer(ownerId, randomUUID(), transfer('1000')),
      ledger.transfer(peerId, randomUUID(), {
        sourceAccountId: targetAccountId, targetAccountId: sourceAccountId, amountMinor: '600',
      }),
    ]);
    expect(await balances(db, sourceAccountId, targetAccountId)).toEqual([9600n, 10400n]);
  });

  it('rolls back a debit and the transaction row when the commit lacks a credit', async () => {
    const id = randomUUID();
    await expect(db.$transaction(async (tx) => {
      await ledger.lockAccounts(tx, sourceAccountId, targetAccountId);
      await tx.financialTransaction.create({ data: {
        id, actorId: ownerId, ...transfer('1300'), amountMinor: 1300n,
        type: 'TRANSFER', status: 'COMPLETED', settledAt: new Date(),
      } });
      await tx.ledgerEntry.create({ data: { transactionId: id, accountId: sourceAccountId, deltaMinor: -1300n } });
      const inside = await tx.account.findUniqueOrThrow({ where: { id: sourceAccountId } });
      expect(inside.balanceMinor).toBe(8700n);
    })).rejects.toThrow();
    expect(await balances(db, sourceAccountId, targetAccountId)).toEqual([10000n, 0n]);
    expect(await db.financialTransaction.findUnique({ where: { id } })).toBeNull();
    expect(await db.ledgerEntry.count({ where: { transactionId: id } })).toBe(0);
  });

  it('forbids direct assignment to a projected account balance', async () => {
    await expect(db.account.update({ where: { id: sourceAccountId }, data: { balanceMinor: 0n } })).rejects.toThrow();
    expect(await balances(db, sourceAccountId)).toEqual([10000n]);
  });
});
