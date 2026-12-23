import { Controller, Get, Module, ServiceUnavailableException } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ApiTags } from '@nestjs/swagger';
import { AuthModule } from './auth/auth.module';
import { RateLimitGuard, SkipRateLimit } from './common/http';
import { Database, InfraModule, RedisStore } from './infra/infra.module';
import { LedgerModule } from './ledger/ledger.module';
import { PaymentsModule } from './payments/payments.module';
import { ReportingModule } from './reporting/reporting.module';

@Controller('health')
@ApiTags('Service')
class HealthController {
  constructor(private readonly db: Database, private readonly redis: RedisStore) {}

  @Get()
  @SkipRateLimit()
  async check() {
    try {
      await Promise.all([this.db.$queryRaw`SELECT 1`, this.redis.ping()]);
    } catch {
      throw new ServiceUnavailableException('A dependency is unavailable');
    }
    return { status: 'ok', database: 'up', redis: 'up' };
  }
}

@Module({
  imports: [InfraModule, AuthModule, LedgerModule, PaymentsModule, ReportingModule],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: RateLimitGuard }],
})
export class AppModule {}
