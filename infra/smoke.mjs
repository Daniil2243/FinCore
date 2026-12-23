import assert from 'node:assert/strict';

const origin = process.env.FINCORE_SMOKE_ORIGIN ?? 'http://localhost:8080';
const login = await fetch(new URL('/api/auth/login', origin), {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'demo@fincore.test', password: 'FinCoreDemo2026!' }),
});
assert.equal(login.status, 200, 'The locally seeded demo user can sign in through Nginx');
assert.match(login.headers.get('set-cookie') ?? '', /HttpOnly/i, 'Refresh cookie is HttpOnly');
const session = await login.json();
assert.equal(session.user.role, 'USER');
assert.ok(session.accessToken, 'The API returned an access token');

const response = await fetch(new URL('/api/accounts', origin), {
  headers: { Authorization: 'Bearer ' + session.accessToken },
});
assert.equal(response.status, 200);
const accounts = await response.json();
assert.ok(Array.isArray(accounts) && accounts.length >= 2, 'The demo has two seeded accounts');
assert.equal(typeof accounts[0].balanceMinor, 'string');
console.log('Demo sign-in and virtual accounts work through Nginx.');
