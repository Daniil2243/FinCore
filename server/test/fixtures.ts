import { randomUUID } from 'node:crypto';
import { Database } from '../src/infra/infra.module';
import { CLEARING_ID, LedgerService } from '../src/ledger/ledger.service';
import { DUMMY_PASSWORD_HASH } from '../src/common/crypto';

export async function createUser(db: Database, role: 'USER' | 'ADMIN' = 'USER') {
  return db.user.create({
    data: {
      email: `${randomUUID()}@fincore.test`,
      passwordHash: DUMMY_PASSWORD_HASH,
      name: 'Test member',
      role,
    },
  });
}

export async function fundAccount(db: Database, actorId: string, accountId: string, amountMinor: bigint) {
  const ledger = new LedgerService(db);
  return db.$transaction(async (tx) => {
    const { source, target } = await ledger.lockAccounts(tx, CLEARING_ID, accountId);
    const operation = await tx.financialTransaction.create({
      data: {
        actorId, sourceAccountId: CLEARING_ID, targetAccountId: accountId, amountMinor,
        type: 'TOPUP', status: 'COMPLETED', settledAt: new Date(),
      },
    });
    await ledger.post(tx, operation, source, target);
    return operation;
  });
}

export async function balances(db: Database, ...ids: string[]) {
  const rows = await db.account.findMany({ where: { id: { in: ids } } });
  const byId = new Map(rows.map((row) => [row.id, row.balanceMinor]));
  return ids.map((id) => byId.get(id));
}
