import {
  Body, CanActivate, ConflictException, Controller, ExecutionContext, Get, HttpCode, Inject,
  Injectable, Module, Patch, Post, Req, Res, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Prisma, Role } from '@prisma/client';
import type { CookieOptions, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { Actor, AuthRateLimit, AuthRequest, Principal } from '../common/http';
import { LoginDto, ProfileDto, RegisterDto } from '../common/dto';
import { DUMMY_PASSWORD_HASH, passwordHash, passwordMatches, sha256 } from '../common/crypto';
import { CONFIG, Config } from '../config';
import { Database } from '../infra/infra.module';

export const publicUser = { id: true, email: true, name: true, role: true, createdAt: true } as const;
type PublicUser = Prisma.UserGetPayload<{ select: typeof publicUser }>;

const ISSUER = 'fincore';
const REFRESH_SECONDS = 7 * 24 * 60 * 60;
const ACCESS_SECONDS = 10 * 60;
const COOKIE_NAME = 'fincore_refresh';

@Injectable()
export class AuthService {
  constructor(
    private readonly db: Database,
    private readonly jwt: JwtService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async register({ email, name, password }: RegisterDto) {
    const hash = await passwordHash(password);
    const user = await this.db.$transaction(async (tx) => {
      const created = await tx.user.create({ data: { email, name, passwordHash: hash }, select: publicUser });
      await tx.auditLog.create({ data: { actorId: created.id, action: 'USER_REGISTERED', entityId: created.id } });
      return created;
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Email already registered');
      }
      throw error;
    });
    return this.openSession(user, 'REGISTER_AUTHENTICATED');
  }

  async login({ email, password }: LoginDto) {
    const user = await this.db.user.findUnique({ where: { email }, select: { ...publicUser, passwordHash: true } });
    const valid = await passwordMatches(password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!valid || !user) throw new UnauthorizedException('Invalid email or password');
    const { passwordHash: _hash, ...visibleUser } = user;
    return this.openSession(visibleUser, 'LOGIN_SUCCEEDED');
  }

  private async openSession(user: PublicUser, action: string) {
    const session = await this.makeRefresh(user.id);
    await this.db.$transaction([
      this.db.refreshSession.create({ data: session.record }),
      this.db.auditLog.create({ data: { actorId: user.id, action, entityId: session.record.id } }),
    ]);
    return this.authenticate(user, session.token);
  }

  async refresh(token: unknown) {
    const claims = await this.readRefresh(token);
    const next = await this.makeRefresh(claims.userId);
    const user = await this.db.$transaction(async (tx) => {
      const updated = await tx.refreshSession.updateMany({
        where: {
          id: claims.sessionId, userId: claims.userId, tokenHash: claims.hash,
          revokedAt: null, expiresAt: { gt: new Date() },
        },
        data: { revokedAt: new Date() },
      });
      if (updated.count !== 1) throw new UnauthorizedException('Refresh session expired or revoked');
      await tx.refreshSession.create({ data: next.record });
      await tx.auditLog.create({ data: { actorId: claims.userId, action: 'SESSION_REFRESHED', entityId: next.record.id } });
      return tx.user.findUniqueOrThrow({ where: { id: claims.userId }, select: publicUser });
    });
    return this.authenticate(user, next.token);
  }

  async logout(token: unknown) {
    if (typeof token !== 'string') return;
    const claims = await this.readRefresh(token).catch(() => undefined);
    if (!claims) return;
    await this.db.$transaction(async (tx) => {
      const revoked = await tx.refreshSession.updateMany({
        where: { id: claims.sessionId, userId: claims.userId, tokenHash: claims.hash, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (revoked.count) {
        await tx.auditLog.create({ data: { actorId: claims.userId, action: 'LOGOUT', entityId: claims.sessionId } });
      }
    });
  }

  async verifyAccess(token: string): Promise<Principal> {
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; role: Role; type: string }>(token, {
        algorithms: ['HS256'], secret: this.config.accessSecret, issuer: ISSUER, audience: 'fincore-api',
      });
      if (payload.type !== 'access' || typeof payload.sub !== 'string' || !Object.values(Role).includes(payload.role)) {
        throw new Error('Invalid token claims');
      }
      return { id: payload.sub, role: payload.role };
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }
  }

  private async authenticate(user: PublicUser, refreshToken: string) {
    const accessToken = await this.jwt.signAsync({ role: user.role, type: 'access' }, {
      algorithm: 'HS256', secret: this.config.accessSecret, subject: user.id,
      issuer: ISSUER, audience: 'fincore-api', expiresIn: ACCESS_SECONDS,
    });
    return { accessToken, user, refreshToken };
  }

  private async makeRefresh(userId: string) {
    const id = randomUUID();
    const token = await this.jwt.signAsync({ type: 'refresh' }, {
      algorithm: 'HS256', secret: this.config.refreshSecret, subject: userId,
      issuer: ISSUER, audience: 'fincore-refresh', jwtid: id, expiresIn: REFRESH_SECONDS,
    });
    return { token, record: { id, userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + REFRESH_SECONDS * 1000) } };
  }

  private async readRefresh(token: unknown) {
    if (typeof token !== 'string' || token.length > 4096) throw new UnauthorizedException('Refresh token required');
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; jti: string; type: string }>(token, {
        algorithms: ['HS256'], secret: this.config.refreshSecret, issuer: ISSUER, audience: 'fincore-refresh',
      });
      if (payload.type !== 'refresh' || typeof payload.sub !== 'string' || typeof payload.jti !== 'string') {
        throw new Error('Invalid refresh claims');
      }
      return { userId: payload.sub, sessionId: payload.jti, hash: sha256(token) };
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
  }
}

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const match = /^Bearer ([^\s]+)$/i.exec(req.get('Authorization') ?? '');
    if (!match || match[1].length > 4096) throw new UnauthorizedException('Bearer token required');
    req.principal = await this.auth.verifyAccess(match[1]);
    return true;
  }
}

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    return context.switchToHttp().getRequest<AuthRequest>().principal?.role === Role.ADMIN;
  }
}

@Controller('auth')
@ApiTags('Authentication')
class AuthController {
  constructor(private readonly auth: AuthService, @Inject(CONFIG) private readonly config: Config) {}

  @Post('register')
  @AuthRateLimit()
  async register(@Body() dto: RegisterDto, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.register(dto));
  }

  @Post('login')
  @AuthRateLimit()
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.login(dto));
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiCookieAuth()
  async refresh(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.refresh(req.cookies?.[COOKIE_NAME]));
  }

  @Post('logout')
  @HttpCode(204)
  @ApiCookieAuth()
  async logout(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[COOKIE_NAME]);
    res.clearCookie(COOKIE_NAME, this.cookieOptions());
    res.setHeader('Cache-Control', 'no-store');
  }

  private respond(res: Response, { refreshToken, ...payload }: Awaited<ReturnType<AuthService['login']>>) {
    res.cookie(COOKIE_NAME, refreshToken, { ...this.cookieOptions(), maxAge: REFRESH_SECONDS * 1000 });
    res.setHeader('Cache-Control', 'no-store');
    return payload;
  }

  private cookieOptions(): CookieOptions {
    return { httpOnly: true, sameSite: 'strict', secure: this.config.cookieSecure, path: '/api/auth' };
  }
}

@Controller('profile')
@ApiTags('Profile')
@ApiBearerAuth()
@UseGuards(AccessGuard)
class ProfileController {
  constructor(private readonly db: Database) {}

  @Get()
  profile(@Actor() actor: Principal) {
    return this.db.user.findUniqueOrThrow({ where: { id: actor.id }, select: publicUser });
  }

  @Patch()
  async updateProfile(@Actor() actor: Principal, @Body() dto: ProfileDto) {
    const [user] = await this.db.$transaction([
      this.db.user.update({ where: { id: actor.id }, data: { name: dto.name }, select: publicUser }),
      this.db.auditLog.create({ data: { actorId: actor.id, action: 'PROFILE_UPDATED', entityId: actor.id } }),
    ]);
    return user;
  }
}

@Module({
  imports: [JwtModule.register({})],
  controllers: [AuthController, ProfileController],
  providers: [AuthService, AccessGuard, AdminGuard],
  exports: [AuthService, AccessGuard, AdminGuard],
})
export class AuthModule {}
