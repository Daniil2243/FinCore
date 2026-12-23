import { Body, Controller, Get, Headers, Module, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { AuthModule, AccessGuard } from '../auth/auth.module';
import { AccountDto, TransferDto } from '../common/dto';
import { Actor, Principal } from '../common/http';
import { Database } from '../infra/infra.module';
import { LedgerService, presentAccount } from './ledger.service';

@Controller('accounts')
@ApiTags('Accounts')
@ApiBearerAuth()
@UseGuards(AccessGuard)
class AccountsController {
  constructor(private readonly db: Database) {}

  @Get()
  async accounts(@Actor() actor: Principal) {
    const accounts = await this.db.account.findMany({
      where: { ownerId: actor.id, kind: 'CUSTOMER' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return accounts.map(presentAccount);
  }

  @Post()
  async create(@Actor() actor: Principal, @Body() dto: AccountDto) {
    const account = await this.db.$transaction(async (tx) => {
      const created = await tx.account.create({ data: { ownerId: actor.id, name: dto.name } });
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'ACCOUNT_CREATED', entityId: created.id } });
      return created;
    });
    return presentAccount(account);
  }
}

@Controller('transfers')
@ApiTags('Transfers')
@ApiBearerAuth()
@UseGuards(AccessGuard)
class TransfersController {
  constructor(private readonly ledger: LedgerService) {}

  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  transfer(@Actor() actor: Principal, @Headers('idempotency-key') key: string | undefined, @Body() dto: TransferDto) {
    return this.ledger.transfer(actor.id, key, dto);
  }
}

@Module({ imports: [AuthModule], controllers: [AccountsController, TransfersController], providers: [LedgerService], exports: [LedgerService] })
export class LedgerModule {}
