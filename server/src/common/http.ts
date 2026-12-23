import {
  CanActivate, createParamDecorator, ExecutionContext, HttpException, HttpStatus, Injectable, SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import type { Request, Response } from 'express';
import { sha256 } from './crypto';
import { RedisStore } from '../infra/infra.module';

const RATE_PROFILE = Symbol('fincoreRateProfile');
export const AuthRateLimit = () => SetMetadata(RATE_PROFILE, 'auth');
export const SkipRateLimit = () => SetMetadata(RATE_PROFILE, 'skip');

export type Principal = { id: string; role: Role };
export type AuthRequest = Request & { principal?: Principal; cookies?: Record<string, unknown> };

export const Actor = createParamDecorator((_value: unknown, context: ExecutionContext) =>
  context.switchToHttp().getRequest<AuthRequest>().principal,
);

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private readonly redis: RedisStore, private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext) {
    const profile = this.reflector.get<'auth' | 'skip' | undefined>(RATE_PROFILE, context.getHandler());
    if (profile === 'skip') return true;
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const ipKey = sha256(req.ip ?? req.socket.remoteAddress ?? 'unknown');
    const sensitive = profile === 'auth';
    const limit = sensitive ? 15 : 180;
    const count = await this.redis.hit(`fincore:rate:${sensitive ? 'auth' : 'api'}:${ipKey}`);
    if (count > limit) {
      res.setHeader('Retry-After', '60');
      throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }
}
