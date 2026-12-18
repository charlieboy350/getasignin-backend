import { describe, expect, it } from 'vitest';
import { api, auth, codeFromLastMail, signupAndLogin, tokenFromLastMail } from './helpers.js';

describe('customer auth (passwordless)', () => {
  it('signs up with a code and reads /me', async () => {
    const { token, account } = await signupAndLogin();
    expect(account).toMatchObject({ email: 'naeem@example.com', emailVerified: true, isSuperAdmin: false });

    const me = await api().get('/api/v1/auth/me').set(auth(token)).expect(200);
    expect(me.body.account.email).toBe('naeem@example.com');
  });

  it('returns field errors for a bad signup', async () => {
    const res = await api().post('/api/v1/auth/signup').send({ email: 'not-an-email', firstName: '', lastName: 'X' }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const fields = res.body.error.details.map((d: { field: string }) => d.field);
    expect(fields).toEqual(expect.arrayContaining(['email', 'firstName']));
  });

  it('normalises email case and rejects duplicate signups', async () => {
    await api().post('/api/v1/auth/signup').send({ email: 'Dup@Example.com', firstName: 'A', lastName: 'B' }).expect(201);
    const res = await api().post('/api/v1/auth/signup').send({ email: 'dup@example.com', firstName: 'A', lastName: 'B' }).expect(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('logs in again with a magic link, and the link works once', async () => {
    await signupAndLogin();
    await api().post('/api/v1/auth/login').send({ email: 'naeem@example.com' }).expect(200);
    const token = tokenFromLastMail('naeem@example.com');
    await api().post('/api/v1/auth/verify-link').send({ token }).expect(200);
    await api().post('/api/v1/auth/verify-link').send({ token }).expect(400);
  });

  it('does not reveal whether an email has an account', async () => {
    const res = await api().post('/api/v1/auth/login').send({ email: 'nobody@example.com' }).expect(200);
    expect(res.body.message).toMatch(/If you have an account/);
  });

  it('locks the code after 5 wrong tries', async () => {
    await signupAndLogin();
    await api().post('/api/v1/auth/login').send({ email: 'naeem@example.com' });
    const code = codeFromLastMail('naeem@example.com');
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      await api().post('/api/v1/auth/verify-code').send({ email: 'naeem@example.com', code: wrong }).expect(400);
    }
    await api().post('/api/v1/auth/verify-code').send({ email: 'naeem@example.com', code }).expect(429);
  });

  it('rotates refresh tokens and revokes on logout', async () => {
    const { refreshToken } = await signupAndLogin();
    const refreshed = await api().post('/api/v1/auth/refresh').send({ refreshToken }).expect(200);
    await api().post('/api/v1/auth/refresh').send({ refreshToken }).expect(401);

    await api().post('/api/v1/auth/logout').send({ refreshToken: refreshed.body.refreshToken }).expect(204);
    await api().post('/api/v1/auth/refresh').send({ refreshToken: refreshed.body.refreshToken }).expect(401);
  });

  it('requires a token for protected routes', async () => {
    await api().get('/api/v1/auth/me').expect(401);
    await api().get('/api/v1/projects').set(auth('garbage')).expect(401);
  });
});
