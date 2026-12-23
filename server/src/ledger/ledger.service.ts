import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Account, FinancialTransaction, Prisma } from '@prisma/client';
import { sha256 } from '../common/crypto';
import { Direction, TransferDto } from '../common/dto';
import { Database } from '../infra/infra.module';

export const CLEARING_ID = '00000000-0000-4000-8000-000000000001';
export type DbTransaction = Prisma.TransactionClient;
export type AccountOwners = { sourceAccount: { ownerId: string | null }; targetAccount: { ownerId: string | null } };

export function presentAccount({ id, name, currency, balanceMinor, createdAt }: Account) {
  return { id, name, currency, balanceMinor: balanceMinor.toString(), createdAt };
}

export function presentTransaction(transaction: FinancialTransaction & AccountOwners, userId?: string) {
  const { id, type, status, amountMinor, description, categoryId, sourceAccountId, targetAccountId, createdAt, settledAt, sourceAccount, targetAccount } = transaction;
  const direction = sourceAccount.ownerId === userId
    ? targetAccount.ownerId === userId ? Direction.INTERNAL : Direction.OUT
    : targetAccount.ownerId === userId ? Direction.IN : undefined;
  return { id, type, status, amountMinor: amountMinor.toString(), description, categoryId, sourceAccountId, targetAccountId, createdAt, settledAt, direction };
}

export const includeOwners = {
  sourceAccount: { select: { ownerId: true } },
  targetAccount: { select: { ownerId: true } },
} satisfies Prisma.FinancialTransactionInclude;

export function validIdempotencyKey(key: string | undefined) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9._:-]{8,128}$/.test(key)) {
    throw new BadRequestException('Idempotency-Key must contain 8 to 128 letters, digits or . _ : -');
  }
  return key;
}

@Injectable()
export class LedgerService {
  constructor(private readonly db: Database) {}

  async transfer(userId: string, keyHeader: string | undefined, input: TransferDto) {
    const key = validIdempotencyKey(keyHeader);
    const sourceAccountId = input.sourceAccountId.toLowerCase();
    const targetAccountId = input.targetAccountId.toLowerCase();
    const amountMinor = BigInt(input.amountMinor);
    const categoryId = input.categoryId ?? null;
    const description = input.description || null;
    if (sourceAccountId === targetAccountId) throw new BadRequestException('Select two different accounts');
    const requestFingerprint = sha256(JSON.stringify([sourceAccountId, targetAccountId, input.amountMinor, categoryId, description]));

    const result = await this.db.$transaction(async (tx) => {
      await this.lockKey(tx, `transfer:${userId}:${key}`);
      const existing = await tx.financialTransaction.findUnique({
        where: { actorId_type_idempotencyKey: { actorId: userId, type: 'TRANSFER', idempotencyKey: key } }, include: includeOwners,
      });
      if (existing) {
        if (existing.requestFingerprint !== requestFingerprint) {
          throw new ConflictException('Idempotency key already used with different parameters');
        }
        return existing;
      }

      // Reject unauthorized sources before requesting a row lock on either account.
      await this.ownedAccount(tx, sourceAccountId, userId);
      const { source, target } = await this.lockAccounts(tx, sourceAccountId, targetAccountId);
      if (source.kind !== 'CUSTOMER' || source.ownerId !== userId || target.kind !== 'CUSTOMER') {
        throw new NotFoundException('Account not found');
      }
      if (source.currency !== target.currency) throw new UnprocessableEntityException('Currencies differ');
      if (source.balanceMinor < amountMinor) throw new UnprocessableEntityException('Insufficient balance');
      if (categoryId && !await tx.category.findUnique({ where: { id: categoryId } })) {
        throw new BadRequestException('Unknown category');
      }
      const transaction = await tx.financialTransaction.create({
        data: {
          actorId: userId, sourceAccountId, targetAccountId, amountMinor, type: 'TRANSFER', status: 'COMPLETED',
          categoryId, description, idempotencyKey: key, requestFingerprint, settledAt: new Date(),
        },
        include: includeOwners,
      });

      await this.post(tx, transaction, source, target);
      await tx.auditLog.create({ data: { actorId: userId, action: 'TRANSFER_COMPLETED', entityId: transaction.id } });
      return transaction;
    }, { maxWait: 5000, timeout: 15000 });
    return presentTransaction(result, userId);
  }

  async lockKey(tx: DbTransaction, key: string) {
    // Return a supported integer column rather than Prisma's unsupported PostgreSQL void type.
    await tx.$queryRaw`SELECT 1::integer FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }

  async ownedAccount(tx: DbTransaction | Database, accountId: string, userId: string) {
    const account = await tx.account.findFirst({ where: { id: accountId, kind: 'CUSTOMER', ownerId: userId } });
    if (!account) throw new NotFoundException('Account not found');
    return account;
  }

  async lockAccounts(tx: DbTransaction, sourceAccountId: string, targetAccountId: string) {
    const accounts = await tx.$queryRaw<Account[]>`
      SELECT * FROM "Account"
      WHERE "id" IN (${sourceAccountId}::uuid, ${targetAccountId}::uuid)
      ORDER BY "id" FOR NO KEY UPDATE
    `;
    const source = accounts.find(({ id }) => id === sourceAccountId);
    const target = accounts.find(({ id }) => id === targetAccountId);
    if (!source || !target) throw new NotFoundException('Account not found');
    return { source, target };
  }

  async post(tx: DbTransaction, transaction: FinancialTransaction, source: Account, target: Account) {
    await tx.ledgerEntry.createMany({ data: [
      { transactionId: transaction.id, accountId: source.id, deltaMinor: -transaction.amountMinor },
      { transactionId: transaction.id, accountId: target.id, deltaMinor: transaction.amountMinor },
    ] });
    const owners = [...new Set([source.ownerId, target.ownerId].filter((id): id is string => id !== null))].sort();
    for (const id of owners) {
      await tx.user.update({ where: { id }, data: { activityVersion: { increment: 1 } }, select: { id: true } });
    }
  }
}
