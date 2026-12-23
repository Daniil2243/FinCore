import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request, { Response } from 'supertest';
import { AppModule } from '../../src/app.module';
import { hmac } from '../../src/common/crypto';
import { CONFIG, Config } from '../../src/config';
import { Database } from '../../src/infra/infra.module';
import { bootstrapHttp } from '../../src/setup';

const PASSWORD = 'FinCore-Integration-Pass-2026!';

function firstCookie(response: Response): string {
  const cookies = response.headers['set-cookie'] as unknown as string[] | undefined;
  if (!cookies?.[0]) throw new Error('Missing session cookie');
  return cookies[0].split(';')[0];
}

describe('FinCore REST API (PostgreSQL and Redis)', () => {
  let app: INestApplication;
  let db: Database;
  let config: Config;
  let memberAccess: string;
  let memberAccount: string;
  let peerAccount: string;
  let memberEmail: string;
  const http = () => request(app.getHttpServer());
  const auth = (token = memberAccess) => `Bearer ${token}`;

  beforeAll(async () => {
    process.env.REDIS_NAMESPACE = `fincore-e2e-${randomUUID()}`;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ rawBody: true, logger: false });
    bootstrapHttp(app);
    await app.init();
    db = app.get(Database);
    config = app.get(CONFIG);

    memberEmail = `${randomUUID()}@fincore.test`;
    const member = await http().post('/api/auth/register').send({ name: 'Member', email: memberEmail, password: PASSWORD }).expect(201);
    const peer = await http().post('/api/auth/register').send({
      name: 'Recipient', email: `${randomUUID()}@fincore.test`, password: PASSWORD,
    }).expect(201);
    memberAccess = member.body.accessToken as string;
    const memberCreated = await http().post('/api/accounts').set('Authorization', auth()).send({ name: 'Everyday' }).expect(201);
    const peerCreated = await http().post('/api/accounts').set('Authorization', auth(peer.body.accessToken)).send({ name: 'Inbox' }).expect(201);
    memberAccount = memberCreated.body.id as string;
    peerAccount = peerCreated.body.id as string;
  });

  afterAll(async () => {
    await app?.close();
    delete process.env.REDIS_NAMESPACE;
  });

  it('serves live dependency health and Swagger OpenAPI', async () => {
    const health = await http().get('/api/health').expect(200);
    expect(health.body).toMatchObject({ status: 'ok', database: 'up', redis: 'up' });
    const spec = await http().get('/api/openapi.json').expect(200);
    expect(spec.body.paths).toHaveProperty('/api/transfers');
    expect(spec.body.paths).toHaveProperty('/api/webhooks/payments');
  });

  it('rejects invalid credentials, missing authorization and attempts to self-assign a role', async () => {
    await http().post('/api/auth/login').send({ email: memberEmail, password: 'wrong-password-long' }).expect(401);
    await http().get('/api/accounts').expect(401);
    await http().post('/api/auth/register').send({
      email: `${randomUUID()}@fincore.test`, password: PASSWORD, name: 'Normal member', role: 'ADMIN',
    }).expect(400);
    await http().get('/api/admin/users').set('Authorization', auth()).expect(403);
  });

  it('rotates a refresh session once and revokes logout sessions', async () => {
    const login = await http().post('/api/auth/login').send({ email: memberEmail, password: PASSWORD }).expect(200);
    const oldCookie = firstCookie(login);
    expect(String(login.headers['set-cookie'])).toContain('HttpOnly');
    expect(login.body).not.toHaveProperty('refreshToken');
    const [a, b] = await Promise.all([
      http().post('/api/auth/refresh').set('Cookie', oldCookie),
      http().post('/api/auth/refresh').set('Cookie', oldCookie),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 401]);
    const rotated = firstCookie(a.status === 200 ? a : b);
    expect(rotated).not.toBe(oldCookie);
    await http().post('/api/auth/logout').set('Cookie', rotated).expect(204);
    await http().post('/api/auth/refresh').set('Cookie', rotated).expect(401);
  });

  it('rejects invalid DTOs and foreign accounts as transfer sources and query filters', async () => {
    await http().post('/api/transfers').set('Authorization', auth()).set('Idempotency-Key', randomUUID())
      .send({ sourceAccountId: memberAccount, targetAccountId: peerAccount, amountMinor: 12.01 }).expect(400);
    await http().post('/api/transfers').set('Authorization', auth()).set('Idempotency-Key', randomUUID())
      .send({ sourceAccountId: peerAccount, targetAccountId: memberAccount, amountMinor: '100' }).expect(404);
    await http().get(`/api/transactions?accountId=${peerAccount}`).set('Authorization', auth()).expect(404);
    await http().get('/api/transactions?limit=1000').set('Authorization', auth()).expect(400);
  });

  it('applies a signed webhook exactly once, updates cached reports and rejects conflicting replays', async () => {
    const before = await http().get('/api/analytics?months=6').set('Authorization', auth()).expect(200);
    const key = randomUUID();
    const payment = await http().post('/api/payments').set('Authorization', auth()).set('Idempotency-Key', key)
      .send({ accountId: memberAccount, amountMinor: '5000' }).expect(201);
    const repeat = await http().post('/api/payments').set('Authorization', auth()).set('Idempotency-Key', key)
      .send({ accountId: memberAccount, amountMinor: '5000' }).expect(201);
    expect(repeat.body.id).toBe(payment.body.id);
    expect(payment.body.status).toBe('PENDING');
    const eventId = randomUUID();
    const event = { eventId, paymentId: payment.body.id, status: 'COMPLETED' };
    const sendWebhook = (body: typeof event, signatureFor = body, when = Math.floor(Date.now() / 1000)) => {
      const timestamp = when.toString();
      const signature = hmac(config.webhookSecret, Buffer.from(`${timestamp}.${JSON.stringify(signatureFor)}`));
      return http().post('/api/webhooks/payments').set('Content-Type', 'application/json')
        .set('X-Webhook-Signature', `t=${timestamp},v1=${signature}`).send(JSON.stringify(body));
    };
    await sendWebhook({ ...event, status: 'FAILED' }, event).expect(401);
    await sendWebhook(event, event, Math.floor(Date.now() / 1000) - 301).expect(401);
    await Promise.all([sendWebhook(event).expect(200), sendWebhook(event).expect(200)]);
    await sendWebhook({ ...event, status: 'FAILED' }).expect(409);
    expect(await db.webhookEvent.count({ where: { transactionId: payment.body.id } })).toBe(1);
    expect(await db.ledgerEntry.count({ where: { transactionId: payment.body.id } })).toBe(2);
    const after = await http().get('/api/analytics?months=6').set('Authorization', auth()).expect(200);
    expect(BigInt(after.body.incomeMinor) - BigInt(before.body.incomeMinor)).toBe(5000n);

    const transfer = await http().post('/api/transfers').set('Authorization', auth()).set('Idempotency-Key', randomUUID())
      .send({ sourceAccountId: memberAccount, targetAccountId: peerAccount, amountMinor: '1200', description: 'Lunch order', categoryId: 'food' })
      .expect(201);
    expect(transfer.body.status).toBe('COMPLETED');
    const history = await http().get('/api/transactions?direction=OUT&status=COMPLETED&query=Lunch&limit=1')
      .set('Authorization', auth()).expect(200);
    expect(history.body).toMatchObject({ total: 1, page: 1, limit: 1, items: [{ id: transfer.body.id, amountMinor: '1200' }] });
  });

  it('exercises failed settlements and account ownership on the mock provider', async () => {
    await http().post('/api/payments').set('Authorization', auth()).set('Idempotency-Key', randomUUID())
      .send({ accountId: peerAccount, amountMinor: '2000' }).expect(404);
    const payment = await http().post('/api/payments').set('Authorization', auth()).set('Idempotency-Key', randomUUID())
      .send({ accountId: memberAccount, amountMinor: '2000' }).expect(201);
    const failed = await http().post(`/api/payments/${payment.body.id}/simulate`).set('Authorization', auth())
      .send({ status: 'FAILED' }).expect(200);
    expect(failed.body.status).toBe('FAILED');
    expect(await db.ledgerEntry.count({ where: { transactionId: payment.body.id } })).toBe(0);
  });

  it('allows administrative queries only with an admin session and omits password hashes', async () => {
    const email = `${randomUUID()}@fincore.test`;
    const registered = await http().post('/api/auth/register').send({ name: 'Administrator', email, password: PASSWORD }).expect(201);
    await db.user.update({ where: { id: registered.body.user.id }, data: { role: 'ADMIN' } });
    const login = await http().post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
    const users = await http().get('/api/admin/users?query=Administrator').set('Authorization', auth(login.body.accessToken)).expect(200);
    const found = (users.body.items as Array<{ id: string }>).find((user) => user.id === registered.body.user.id);
    expect(found).toMatchObject({ email, role: 'ADMIN' });
    expect(found).not.toHaveProperty('passwordHash');
    await http().get('/api/admin/audit?query=LOGIN_SUCCEEDED').set('Authorization', auth(login.body.accessToken)).expect(200);
  });

  it('enforces the sensitive request limit in Redis', async () => {
    const attempts = [];
    for (let attempt = 0; attempt < 16; attempt++) {
      attempts.push(await http().post('/api/auth/login').send({ email: memberEmail, password: 'wrong-password-long' }));
    }
    const last = attempts.at(-1);
    expect(last?.status).toBe(429);
    expect(last?.headers['retry-after']).toBe('60');
  });
});
