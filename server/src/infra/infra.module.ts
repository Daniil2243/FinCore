import { Global, Inject, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { CONFIG, Config, readConfig } from '../config';

@Injectable()
export class Database extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(@Inject(CONFIG) config: Config) {
    super({ datasourceUrl: config.databaseUrl });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}

const WINDOW_IN_SECONDS = 60;
const RATE_LIMIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
`;

@Injectable()
export class RedisStore implements OnModuleDestroy {
  private readonly logger = new Logger(RedisStore.name);
  private readonly client: Redis;
  private readonly keyPrefix: string;

  constructor(@Inject(CONFIG) config: Config) {
    this.keyPrefix = config.redisNamespace + ':';
    this.client = new Redis(config.redisUrl, {
      maxRetriesPerRequest: 1,
      commandTimeout: 1500,
      connectTimeout: 3000,
      retryStrategy: (attempt) => Math.min(250 * attempt, 2000),
    });
    this.client.on('error', () => this.logger.warn('Redis connection error'));
  }

  async onModuleDestroy() {
    this.client.disconnect();
  }

  async ping() {
    await this.client.ping();
  }

  async hit(key: string) {
    try {
      return Number(await this.client.eval(RATE_LIMIT_SCRIPT, 1, this.keyPrefix + key, WINDOW_IN_SECONDS));
    } catch {
      throw new ServiceUnavailableException('Rate limiting unavailable');
    }
  }

  async cached<T>(key: string, producer: () => Promise<T>): Promise<T> {
    try {
      const value = await this.client.get(this.keyPrefix + key);
      if (value !== null) return JSON.parse(value) as T;
    } catch {
      this.logger.warn('Cache read failed');
    }
    const fresh = await producer();
    try {
      await this.client.set(this.keyPrefix + key, JSON.stringify(fresh), 'EX', 120);
    } catch {
      this.logger.warn('Cache write failed');
    }
    return fresh;
  }
}

@Global()
@Module({ providers: [{ provide: CONFIG, useFactory: readConfig }, Database, RedisStore], exports: [CONFIG, Database, RedisStore] })
export class InfraModule {}
