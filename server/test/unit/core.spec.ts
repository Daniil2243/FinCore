import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { hmac, hexEquals, passwordHash, passwordMatches } from '../../src/common/crypto';
import { LoginDto, TransferDto } from '../../src/common/dto';
import { validIdempotencyKey } from '../../src/ledger/ledger.service';

describe('Financial and authentication input', () => {
  const transfer = {
    sourceAccountId: randomUUID(),
    targetAccountId: randomUUID(),
    amountMinor: '1250',
  };

  it.each(['-1', '0', '01', '0.99', '1e2', '1234567890123', 100])('rejects amount %p', async (amountMinor) => {
    const errors = await validate(plainToInstance(TransferDto, { ...transfer, amountMinor }));
    expect(errors.map((error) => error.property)).toContain('amountMinor');
  });

  it('accepts canonical positive cents and preserves their type', async () => {
    const dto = plainToInstance(TransferDto, transfer);
    expect(await validate(dto)).toHaveLength(0);
    expect(typeof dto.amountMinor).toBe('string');
  });

  it('normalizes email without changing the password', async () => {
    const dto = plainToInstance(LoginDto, { email: ' User@Example.Test ', password: ' Test Password! ' });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.email).toBe('user@example.test');
    expect(dto.password).toBe(' Test Password! ');
  });

  it('validates accepted idempotency key syntax', () => {
    const key = randomUUID();
    expect(validIdempotencyKey(key)).toBe(key);
    expect(() => validIdempotencyKey(undefined)).toThrow(BadRequestException);
    expect(() => validIdempotencyKey('invalid key')).toThrow(BadRequestException);
  });
});

describe('Persisted credentials and webhook signature verification', () => {
  it('uses a random salt and verifies the correct password', async () => {
    const input = 'demo-pass-for-unit-test';
    const [first, second] = await Promise.all([passwordHash(input), passwordHash(input)]);
    expect(first).not.toBe(second);
    expect(await passwordMatches(input, first)).toBe(true);
    expect(await passwordMatches('mismatched-password', first)).toBe(false);
    expect(await passwordMatches(input, 'broken persisted hash')).toBe(false);
  });

  it('accepts an identical HMAC and rejects changes to the bytes', () => {
    const data = Buffer.from('timestamp.{"status":"COMPLETED"}');
    const first = hmac('dummy-test-key', data);
    expect(hexEquals(first, hmac('dummy-test-key', data))).toBe(true);
    expect(hexEquals(first, hmac('dummy-test-key', Buffer.from('different body')))).toBe(false);
    expect(hexEquals(first, 'short')).toBe(false);
  });
});
