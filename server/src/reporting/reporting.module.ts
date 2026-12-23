import { Controller, Get, Module, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { AccessGuard, AdminGuard, AuthModule, publicUser } from '../auth/auth.module';
import { AnalyticsQueryDto, Direction, PaginationDto, TransactionQueryDto } from '../common/dto';
import { Actor, Principal } from '../common/http';
import { Database, RedisStore } from '../infra/infra.module';
import { includeOwners, LedgerService, presentTransaction } from '../ledger/ledger.service';
import { LedgerModule } from '../ledger/ledger.module';

function pagination({ page, limit }: PaginationDto) {
  return { skip: (page - 1) * limit, take: limit };
}
function paginated<T>(items: T[], total: number, { page, limit }: PaginationDto) {
  return { items, total, page, limit };
}
const latestFirst = [{ createdAt: 'desc' }, { id: 'desc' }] satisfies
  Prisma.FinancialTransactionOrderByWithRelationInput[];
const repeatableRead = { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead };

function transactionSearch(query: string | undefined): Prisma.FinancialTransactionWhereInput {
  if (!query) return {};
  const idMatch = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(query);
  return { OR: [
    { description: { contains: query, mode: 'insensitive' } },
    { category: { name: { contains: query, mode: 'insensitive' } } },
    ...(idMatch ? [{ id: query }] : []),
  ] };
}

function transactionScope(userId: string, direction?: Direction): Prisma.FinancialTransactionWhereInput {
  if (direction === Direction.IN) {
    return { targetAccount: { ownerId: userId }, sourceAccount: { OR: [{ ownerId: null }, { ownerId: { not: userId } }] } };
  }
  if (direction === Direction.OUT) {
    return { sourceAccount: { ownerId: userId }, NOT: { targetAccount: { ownerId: userId } } };
  }
  if (direction === Direction.INTERNAL) {
    return { sourceAccount: { ownerId: userId }, targetAccount: { ownerId: userId } };
  }
  return { OR: [{ sourceAccount: { ownerId: userId } }, { targetAccount: { ownerId: userId } }] };
}

@Controller()
@ApiTags('Transactions and categories')
@ApiBearerAuth()
@UseGuards(AccessGuard)
class TransactionsController {
  constructor(private readonly db: Database, private readonly ledger: LedgerService) {}

  @Get('transactions')
  async history(@Actor() { id: userId }: Principal, @Query() query: TransactionQueryDto) {
    const { accountId, status, categoryId } = query;
    if (accountId) await this.ledger.ownedAccount(this.db, accountId, userId);
    const where: Prisma.FinancialTransactionWhereInput = {
      status,
      categoryId,
      AND: [
        transactionScope(userId, query.direction),
        transactionSearch(query.query),
        ...(accountId ? [{ OR: [{ sourceAccountId: accountId }, { targetAccountId: accountId }] }] : []),
      ],
    };
    const [rows, total] = await this.db.$transaction([
      this.db.financialTransaction.findMany({ where, include: includeOwners, orderBy: latestFirst, ...pagination(query) }),
      this.db.financialTransaction.count({ where }),
    ], repeatableRead);
    return paginated(rows.map((row) => presentTransaction(row, userId)), total, query);
  }

  @Get('categories')
  categories() {
    return this.db.category.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } });
  }
}

type AggregateRow = {
  month: string;
  categoryId: string | null;
  name: string | null;
  incomeMinor: string;
  expenseMinor: string;
};

@Controller('analytics')
@ApiTags('Analytics')
@ApiBearerAuth()
@UseGuards(AccessGuard)
class AnalyticsController {
  constructor(private readonly db: Database, private readonly redis: RedisStore) {}

  @Get()
  async analytics(@Actor() { id: userId }: Principal, @Query() { months }: AnalyticsQueryDto) {
    const { activityVersion } = await this.db.user.findUniqueOrThrow({
      where: { id: userId }, select: { activityVersion: true },
    });
    const now = new Date();
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months + 1, 1));
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    return this.redis.cached(`fincore:analytics:${userId}:${first.toISOString().slice(0, 7)}:${months}:${activityVersion}`, async () => {
      const rows = await this.db.$queryRaw<AggregateRow[]>`
        SELECT to_char(f."settledAt" AT TIME ZONE 'UTC', 'YYYY-MM') AS "month",
               c."id" AS "categoryId", c."name",
               COALESCE(SUM(CASE WHEN t."ownerId" = ${userId}::uuid THEN f."amountMinor" ELSE 0 END), 0)::text AS "incomeMinor",
               COALESCE(SUM(CASE WHEN s."ownerId" = ${userId}::uuid THEN f."amountMinor" ELSE 0 END), 0)::text AS "expenseMinor"
        FROM "FinancialTransaction" f
          JOIN "Account" s ON s."id" = f."sourceAccountId"
          JOIN "Account" t ON t."id" = f."targetAccountId"
          LEFT JOIN "Category" c ON c."id" = f."categoryId"
        WHERE f."status" = 'COMPLETED'
          AND f."settledAt" >= ${first} AND f."settledAt" < ${next}
          AND ((s."ownerId" = ${userId}::uuid AND t."ownerId" IS DISTINCT FROM ${userId}::uuid)
            OR (t."ownerId" = ${userId}::uuid AND s."ownerId" IS DISTINCT FROM ${userId}::uuid))
        GROUP BY 1, 2, 3
      `;

      const monthly = new Map<string, { incomeMinor: bigint; expenseMinor: bigint }>();
      const categories = new Map<string, { name: string; amountMinor: bigint }>();
      for (let i = 0; i < months; i++) {
        const month = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + i, 1)).toISOString().slice(0, 7);
        monthly.set(month, { incomeMinor: 0n, expenseMinor: 0n });
      }

      let incomeMinor = 0n;
      let expenseMinor = 0n;
      for (const row of rows) {
        const income = BigInt(row.incomeMinor);
        const expense = BigInt(row.expenseMinor);
        const month = monthly.get(row.month);
        if (!month) continue;
        month.incomeMinor += income;
        month.expenseMinor += expense;
        incomeMinor += income;
        expenseMinor += expense;
        if (expense > 0n) {
          const id = row.categoryId ?? 'uncategorized';
          const entry = categories.get(id) ?? { name: row.name ?? 'Uncategorized', amountMinor: 0n };
          entry.amountMinor += expense;
          categories.set(id, entry);
        }
      }
      return {
        incomeMinor: String(incomeMinor),
        expenseMinor: String(expenseMinor),
        monthly: [...monthly].map(([month, totals]) => ({
          month, incomeMinor: String(totals.incomeMinor), expenseMinor: String(totals.expenseMinor),
        })),
        categories: [...categories].map(([id, category]) => ({
          id, name: category.name, amountMinor: String(category.amountMinor),
        })).sort((a, b) => a.name.localeCompare(b.name)),
      };
    });
  }
}

@Controller('admin')
@ApiTags('Administration')
@ApiBearerAuth()
@UseGuards(AccessGuard, AdminGuard)
class AdminController {
  constructor(private readonly db: Database) {}

  @Get('users')
  async users(@Query() query: PaginationDto) {
    const search = query.query;
    const where: Prisma.UserWhereInput = search ? { OR: [
      { name: { contains: search, mode: 'insensitive' } },
      { email: { contains: search, mode: 'insensitive' } },
    ] } : {};
    const [rows, total] = await this.db.$transaction([
      this.db.user.findMany({ where, orderBy: latestFirst, select: publicUser, ...pagination(query) }),
      this.db.user.count({ where }),
    ], repeatableRead);
    return paginated(rows, total, query);
  }

  @Get('transactions')
  async transactions(@Query() query: TransactionQueryDto) {
    const where = { ...transactionSearch(query.query), status: query.status, categoryId: query.categoryId };
    const [rows, total] = await this.db.$transaction([
      this.db.financialTransaction.findMany({ where, include: includeOwners, orderBy: latestFirst, ...pagination(query) }),
      this.db.financialTransaction.count({ where }),
    ], repeatableRead);
    return paginated(rows.map((row) => presentTransaction(row)), total, query);
  }

  @Get('audit')
  async audit(@Query() query: PaginationDto) {
    const where: Prisma.AuditLogWhereInput = query.query
      ? { action: { contains: query.query, mode: 'insensitive' } }
      : {};
    const [rows, total] = await this.db.$transaction([
      this.db.auditLog.findMany({ where, orderBy: latestFirst, ...pagination(query) }),
      this.db.auditLog.count({ where }),
    ], repeatableRead);
    return paginated(rows, total, query);
  }
}

@Module({ imports: [AuthModule, LedgerModule], controllers: [TransactionsController, AnalyticsController, AdminController] })
export class ReportingModule {}
