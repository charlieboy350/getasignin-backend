import { describe, expect, it } from 'vitest';
import { api, auth, PASSWORD, signupAndLogin, tokenFromLastMail } from './helpers.js';

describe('customer auth', () => {
  it('signs up, verifies email, logs in and reads /me', async () => {
    const { token, account } = await signupAndLogin();
    expect(account).toMatchObject({ email: 'naeem@example.com', emailVerified: true, isSuperAdmin: false });

    const me = await api().get('/api/v1/auth/me').set(auth(token)).expect(200);
    expect(me.body.account.email).toBe('naeem@example.com');
  });

  it('returns field errors for a bad signup', async () => {
    const res = await api()
      .post('/api/v1/auth/signup')
      .send({ email: 'not-an-email', password: 'short', firstName: '', lastName: 'X' })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const fields = res.body.error.details.map((d: { field: string }) => d.field);
    expect(fields).toEqual(expect.arrayContaining(['email', 'password', 'firstName']));
  });

  it('normalises email case and rejects duplicates', async () => {
    const body = { email: 'Dup@Example.com', password: PASSWORD, firstName: 'A', lastName: 'B' };
    await api().post('/api/v1/auth/signup').send(body).expect(201);
    const res = await api().post('/api/v1/auth/signup').send({ ...body, email: 'dup@example.com' }).expect(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('blocks login until the email is verified', async () => {
    await api().post('/api/v1/auth/signup').send({ email: 'a@example.com', password: PASSWORD, firstName: 'A', lastName: 'B' });
    const res = await api().post('/api/v1/auth/login').send({ email: 'a@example.com', password: PASSWORD }).expect(403);
    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('rejects a wrong password', async () => {
    await signupAndLogin();
    await api().post('/api/v1/auth/login').send({ email: 'naeem@example.com', password: 'Wrong1234' }).expect(401);
  });

  it('rotates refresh tokens and revokes on logout', async () => {
    const { refreshToken } = await signupAndLogin();
    const refreshed = await api().post('/api/v1/auth/refresh').send({ refreshToken }).expect(200);
    await api().post('/api/v1/auth/refresh').send({ refreshToken }).expect(401);

    await api().post('/api/v1/auth/logout').send({ refreshToken: refreshed.body.refreshToken }).expect(204);
    await api().post('/api/v1/auth/refresh').send({ refreshToken: refreshed.body.refreshToken }).expect(401);
  });

  it('resets a forgotten password', async () => {
    await signupAndLogin();
    await api().post('/api/v1/auth/forgot-password').send({ email: 'naeem@example.com' }).expect(200);
    const token = tokenFromLastMail('naeem@example.com');
    await api().post('/api/v1/auth/reset-password').send({ token, password: 'N3wPassword!' }).expect(200);
    await api().post('/api/v1/auth/reset-password').send({ token, password: 'N3wPassword!' }).expect(400);
    await api().post('/api/v1/auth/login').send({ email: 'naeem@example.com', password: 'N3wPassword!' }).expect(200);
  });

  it('requires a token for protected routes', async () => {
    await api().get('/api/v1/auth/me').expect(401);
    await api().get('/api/v1/projects').set(auth('garbage')).expect(401);
  });
});
