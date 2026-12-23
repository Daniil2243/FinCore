import { CanActivate, createParamDecorator, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Role } from '@prisma/client';
import type { Request, Response } from 'express';
import { sha256 } from './crypto';
import { RedisStore } from '../infra/infra.module';

export type Principal = { id: string; role: Role };
export type AuthRequest = Request & { principal?: Principal; cookies?: Record<string, unknown> };

export const Actor = createParamDecorator((_value: unknown, context: ExecutionContext) =>
  context.switchToHttp().getRequest<AuthRequest>().principal,
);

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private readonly redis: RedisStore) {}

  async canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    if (req.path === '/api/health') return true;
    const ipKey = sha256(req.ip ?? req.socket.remoteAddress ?? 'unknown');
    const sensitive = req.method === 'POST' && ['/api/auth/login', '/api/auth/register'].includes(req.path);
    const limit = sensitive ? 15 : 180;
    const count = await this.redis.hit(`fincore:rate:${sensitive ? 'auth' : 'api'}:${ipKey}`);
    if (count > limit) {
      res.setHeader('Retry-After', '60');
      throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }
}
