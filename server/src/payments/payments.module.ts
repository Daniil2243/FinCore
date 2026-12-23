import {
  Body, ConflictException, Controller, Headers, HttpCode, Inject, Injectable, Module, NotFoundException, Param,
  ParseUUIDPipe, Post, RawBodyRequest, Req, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { AccessGuard, AuthModule } from '../auth/auth.module';
import { hexEquals, hmac, sha256 } from '../common/crypto';
import { PaymentDto, SettlementDto, SettlementStatus, WebhookDto } from '../common/dto';
import { Actor, Principal } from '../common/http';
import { CONFIG, Config } from '../config';
import { Database } from '../infra/infra.module';
import { LedgerModule } from '../ledger/ledger.module';
import { CLEARING_ID, includeOwners, LedgerService, presentTransaction, validIdempotencyKey } from '../ledger/ledger.service';

const WEBHOOK_TOLERANCE_SECONDS = 300;

@Injectable()
export class PaymentsService {
  constructor(
    private readonly db: Database,
    private readonly ledger: LedgerService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async create(userId: string, keyHeader: string | undefined, dto: PaymentDto) {
    const key = keyHeader === undefined ? null : validIdempotencyKey(keyHeader);
    const accountId = dto.accountId.toLowerCase();
    const requestFingerprint = key ? sha256(JSON.stringify([accountId, dto.amountMinor])) : null;
    const transaction = await this.db.$transaction(async (tx) => {
      if (key) {
        await this.ledger.lockKey(tx, 'topup:' + userId + ':' + key);
        const previous = await tx.financialTransaction.findUnique({
          where: { actorId_type_idempotencyKey: { actorId: userId, type: 'TOPUP', idempotencyKey: key } },
          include: includeOwners,
        });
        if (previous) {
          if (previous.requestFingerprint !== requestFingerprint) {
            throw new ConflictException('Idempotency key already used with different parameters');
          }
          return previous;
        }
      }
      const target = await this.ledger.ownedAccount(tx, accountId, userId);
      const created = await tx.financialTransaction.create({
        data: {
          actorId: userId, sourceAccountId: CLEARING_ID, targetAccountId: target.id, amountMinor: BigInt(dto.amountMinor),
          type: 'TOPUP', status: 'PENDING', description: 'Demo top-up', idempotencyKey: key, requestFingerprint,
        },
        include: includeOwners,
      });
      await tx.auditLog.create({ data: { actorId: userId, action: 'PAYMENT_PENDING', entityId: created.id } });
      return created;
    });
    return presentTransaction(transaction, userId);
  }

  async simulate(userId: string, id: string, status: SettlementStatus) {
    const existing = await this.db.financialTransaction.findFirst({
      where: { id, type: 'TOPUP', targetAccount: { ownerId: userId } },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Payment not found');
    const event = { eventId: randomUUID(), paymentId: existing.id, status };
    const bytes = Buffer.from(JSON.stringify(event));
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = `t=${timestamp},v1=${this.signature(timestamp, bytes)}`;
    return this.webhook(bytes, signature, event, userId);
  }

  private signature(timestamp: string, bytes: Buffer) {
    return hmac(this.config.webhookSecret, Buffer.concat([Buffer.from(`${timestamp}.`), bytes]));
  }

  async webhook(bytes: Buffer | undefined, header: string | undefined, event: WebhookDto, viewerId?: string) {
    const parsed = /^t=(\d{10}),v1=([a-f0-9]{64})$/.exec(header ?? '');
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (!bytes || !parsed || Math.abs(nowSeconds - Number(parsed[1])) > WEBHOOK_TOLERANCE_SECONDS ||
        !hexEquals(this.signature(parsed[1], bytes), parsed[2])) {
      throw new UnauthorizedException('Invalid webhook signature or timestamp');
    }

    const paymentId = event.paymentId.toLowerCase();
    const eventId = event.eventId.toLowerCase();
    const result = await this.db.$transaction(async (tx) => {
      await this.ledger.lockKey(tx, `provider-event:${eventId}`);
      await this.ledger.lockKey(tx, `payment:${paymentId}`);
      const transaction = await tx.financialTransaction.findFirst({
        where: { id: paymentId, type: 'TOPUP' }, include: includeOwners,
      });
      if (!transaction) throw new NotFoundException('Payment not found');
      const received = await tx.webhookEvent.findUnique({ where: { id: eventId } });
      if (received) {
        if (received.transactionId !== transaction.id || received.status !== event.status) {
          throw new ConflictException('Event ID already used for different data');
        }
        return transaction;
      }

      if (transaction.status !== 'PENDING' && transaction.status !== event.status) {
        throw new ConflictException('Payment has a different terminal status');
      }
      await tx.webhookEvent.create({ data: { id: eventId, transactionId: transaction.id, status: event.status } });
      if (transaction.status !== 'PENDING') return transaction;

      const settled = await tx.financialTransaction.update({
        where: { id: transaction.id },
        data: { status: event.status, settledAt: new Date() },
        include: includeOwners,
      });
      if (settled.status === 'COMPLETED') {
        const { source, target } = await this.ledger.lockAccounts(tx, settled.sourceAccountId, settled.targetAccountId);
        await this.ledger.post(tx, settled, source, target);
      }
      await tx.auditLog.create({ data: {
        actorId: transaction.actorId, action: `PAYMENT_${settled.status}`, entityId: settled.id, metadata: { eventId },
      } });
      return settled;
    }, { maxWait: 5000, timeout: 15000 });
    return presentTransaction(result, viewerId);
  }
}

@Controller('payments')
@ApiTags('Demo payments')
@ApiBearerAuth()
@UseGuards(AccessGuard)
class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  create(@Actor() actor: Principal, @Headers('idempotency-key') key: string | undefined, @Body() dto: PaymentDto) {
    return this.payments.create(actor.id, key, dto);
  }

  @Post(':id/simulate')
  @HttpCode(200)
  simulate(@Actor() actor: Principal, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string, @Body() dto: SettlementDto) {
    return this.payments.simulate(actor.id, id, dto.status);
  }
}

@Controller('webhooks')
@ApiTags('Provider webhooks')
class WebhooksController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('payments')
  @HttpCode(200)
  @ApiHeader({ name: 'X-Webhook-Signature', required: true, description: 't=<Unix seconds>,v1=<hex HMAC over timestamp.raw_body>' })
  async receive(
    @Req() req: RawBodyRequest<Request>, @Headers('x-webhook-signature') header: string | undefined, @Body() dto: WebhookDto,
  ) {
    await this.payments.webhook(req.rawBody, header, dto);
    return { received: true };
  }
}

@Module({ imports: [AuthModule, LedgerModule], controllers: [PaymentsController, WebhooksController], providers: [PaymentsService] })
export class PaymentsModule {}
