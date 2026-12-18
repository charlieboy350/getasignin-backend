import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { env } from '../src/config/env.js';
import { db } from '../src/db/knex.js';
import { HttpError } from '../src/lib/errors.js';
import { google } from '../src/modules/signin/google.js';
import { api, app, auth, createProject, signupAndLogin, tokenFromLastMail } from './helpers.js';

const REFERRER = 'http://localhost:5173/login';

// A customer with a sandbox app locked to localhost.
async function setupProject(name = 'My Shop', profileForm?: Record<string, unknown>) {
  const { token } = await signupAndLogin(`${name.replace(/\s/g, '').toLowerCase()}@owner.com`, 'Owner');
  const { project, apps } = await createProject(token, name);
  const base = `/api/v1/projects/${project.id}`;
  await api()
    .patch(`${base}/apps/sandbox`)
    .set(auth(token))
    .send({ allowedDomain: 'localhost', redirectUrl: 'http://localhost:5173/auth/callback' })
    .expect(200);
  if (profileForm) await api().put(`${base}/settings/profile-form`).set(auth(token)).send(profileForm).expect(200);

  const sandbox = apps.find((a: { environment: string }) => a.environment === 'sandbox');
  return { token, base, publishableKey: sandbox.publishableKey as string, secretKey: sandbox.secretKey as string };
}

const browser = () => request.agent(app);

describe('end user sign-in', () => {
  it('signs in with an email code, fills the profile, and the customer exchanges the code', async () => {
    const project = await setupProject('My Shop', {
      name: 'first_last', gender: true, dateOfBirth: 'year', mobileNumber: false, avatar: false, geolocation: false,
    });
    const b = browser();

    const start = await b.post('/api/v1/public/flows').send({ publishableKey: project.publishableKey, referrer: REFERRER, state: 'xyz' }).expect(201);
    expect(start.body).toMatchObject({ status: 'email', project: { environment: 'sandbox', methods: { getasignin: true } } });
    const flow = `/api/v1/public/flows/${start.body.flowId}`;

    const sent = await b.post(`${flow}/email`).send({ email: 'Ali@Gmail.com' }).expect(200);
    expect(sent.body.status).toBe('code_sent');
    expect(sent.body.sandboxCode).toMatch(/^\d{6}$/);

    const wrong = sent.body.sandboxCode === '000000' ? '111111' : '000000';
    await b.post(`${flow}/verify`).send({ code: wrong }).expect(400);

    const verified = await b.post(`${flow}/verify`).send({ code: sent.body.sandboxCode }).expect(200);
    expect(verified.headers['set-cookie']?.[0]).toMatch(/gas_identity=/);
    expect(verified.body).toMatchObject({ status: 'profile', missingFields: ['firstName', 'lastName', 'gender', 'dateOfBirth'] });

    const bad = await b.post(`${flow}/profile`).send({ firstName: 'Ali', lastName: '', gender: 'x', dateOfBirth: '95' }).expect(400);
    expect(new Set(bad.body.error.details.map((d: { field: string }) => d.field))).toEqual(new Set(['lastName', 'gender', 'dateOfBirth']));

    const done = await b
      .post(`${flow}/profile`)
      .set('cf-ipcountry', 'PK')
      .send({ firstName: 'Ali', lastName: 'Khan', gender: 'male', dateOfBirth: '1995' })
      .expect(200);
    expect(done.body.status).toBe('complete');
    expect(done.body.redirect).toMatchObject({ url: 'http://localhost:5173/auth/callback', method: 'POST', fields: { state: 'xyz' } });

    const posted = JSON.parse(done.body.redirect.fields.user);
    expect(posted.user).toMatchObject({ email: 'ali@gmail.com', firstName: 'Ali', lastName: 'Khan', gender: 'male', dateOfBirth: '1995' });
    expect(posted.signin).toMatchObject({ isNewUser: true, provider: 'email', signinCount: 1, previousSigninAt: null, referrer: REFERRER });
    expect(posted.signin.location.ip).toMatchObject({ country: 'PK' });

    const code = done.body.redirect.fields.code;
    await api().post('/api/v1/public/token').set('Authorization', 'Bearer sk_test_wrong').send({ code }).expect(401);
    const exchanged = await api().post('/api/v1/public/token').set('Authorization', `Bearer ${project.secretKey}`).send({ code }).expect(200);
    expect(exchanged.body.user.email).toBe('ali@gmail.com');
    await api().post('/api/v1/public/token').set('Authorization', `Bearer ${project.secretKey}`).send({ code }).expect(400);

    await b.get(flow).expect(410);
  });

  it('blocks sites that are not the locked domain but keeps the attempt', async () => {
    const project = await setupProject();
    const res = await browser().post('/api/v1/public/flows').send({ publishableKey: project.publishableKey, referrer: 'https://evil.com/' }).expect(403);
    expect(res.body.error.message).toMatch(/localhost/);
    await browser().post('/api/v1/public/flows').send({ publishableKey: project.publishableKey }).expect(403);

    const saved = await db('signin_flows').select('referrer');
    expect(saved.map((r) => r.referrer)).toContain('https://evil.com/');
  });

  it('verifies an email once, then another project only asks to Allow', async () => {
    const shop = await setupProject('Shop One', { name: 'off', gender: false, dateOfBirth: 'off', mobileNumber: false, avatar: false, geolocation: false });
    const blog = await setupProject('Blog Two', { name: 'off', gender: false, dateOfBirth: 'off', mobileNumber: false, avatar: false, geolocation: false });
    const b = browser();

    const first = await b.post('/api/v1/public/flows').send({ publishableKey: shop.publishableKey, referrer: REFERRER }).expect(201);
    const sent = await b.post(`/api/v1/public/flows/${first.body.flowId}/email`).send({ email: 'sara@example.com' });
    const done = await b.post(`/api/v1/public/flows/${first.body.flowId}/verify`).send({ code: sent.body.sandboxCode }).expect(200);
    expect(done.body.status).toBe('complete');

    const second = await b.post('/api/v1/public/flows').send({ publishableKey: blog.publishableKey, referrer: REFERRER }).expect(201);
    expect(second.body).toMatchObject({ status: 'consent', email: 'sara@example.com' });
    const allowed = await b.post(`/api/v1/public/flows/${second.body.flowId}/allow`).expect(200);
    expect(allowed.body.status).toBe('complete');

    // A different browser without the cookie can't skip the code.
    const stranger = await browser().post('/api/v1/public/flows').send({ publishableKey: blog.publishableKey, referrer: REFERRER }).expect(201);
    expect(stranger.body.status).toBe('email');
    await browser().post(`/api/v1/public/flows/${second.body.flowId}/allow`).expect(410);

    const identities = await db('identities').count({ n: '*' }).first();
    const endUsers = await db('end_users').count({ n: '*' }).first();
    expect([Number(identities?.n), Number(endUsers?.n)]).toEqual([1, 2]);

    // Returning to the first shop counts as a second sign-in, not a new user.
    const again = await b.post('/api/v1/public/flows').send({ publishableKey: shop.publishableKey, referrer: REFERRER });
    const back = await b.post(`/api/v1/public/flows/${again.body.flowId}/allow`).expect(200);
    const payload = JSON.parse(back.body.redirect.fields.user);
    expect(payload.signin).toMatchObject({ isNewUser: false, signinCount: 2 });
    expect(payload.signin.previousSigninAt).not.toBeNull();
  });

  it('signs in with the magic link', async () => {
    const project = await setupProject('Link Shop', { name: 'off', gender: false, dateOfBirth: 'off', mobileNumber: false, avatar: false, geolocation: false });
    const start = await browser().post('/api/v1/public/flows').send({ publishableKey: project.publishableKey, referrer: REFERRER });
    await browser().post(`/api/v1/public/flows/${start.body.flowId}/email`).send({ email: 'link@example.com' });

    const token = tokenFromLastMail('link@example.com');
    const res = await browser().post('/api/v1/public/verify-link').send({ token }).expect(200);
    expect(res.body.status).toBe('complete');
    await browser().post('/api/v1/public/verify-link').send({ token }).expect(400);
  });

  it('signs in with Google and prefills the name', async () => {
    env.GOOGLE_CLIENT_ID = 'test-client';
    env.GOOGLE_CLIENT_SECRET = 'test-secret';
    const project = await setupProject('Google Shop', { name: 'first_last', gender: true, dateOfBirth: 'off', mobileNumber: false, avatar: true, geolocation: false });
    await api()
      .put(`${project.base}/settings/signin`)
      .set(auth(project.token))
      .send({ providers: { google: true, github: false, meta: false }, captcha: 'none', twoFactor: 'off', passkeys: false })
      .expect(200);

    const spy = vi.spyOn(google, 'fetchProfile').mockResolvedValue({
      sub: 'google-123', email: 'zara@gmail.com', emailVerified: true, givenName: 'Zara', familyName: 'Ahmed', picture: 'https://lh3.googleusercontent.com/a',
    });

    const b = browser();
    const start = await b.post('/api/v1/public/flows').send({ publishableKey: project.publishableKey, referrer: REFERRER });
    expect(start.body.project.methods.google).toBe(true);

    const toGoogle = await b.get(`/api/v1/public/flows/${start.body.flowId}/google`).expect(302);
    const state = new URL(toGoogle.headers.location).searchParams.get('state');
    await b.get('/api/v1/public/oauth/google/callback').query({ state: `${start.body.flowId}.forged`, code: 'c' }).expect(400);
    const back = await b.get('/api/v1/public/oauth/google/callback').query({ state, code: 'google-code' }).expect(302);
    expect(back.headers.location).toBe(`${env.APP_URL}/signin/${start.body.flowId}`);

    const flow = await b.get(`/api/v1/public/flows/${start.body.flowId}`).expect(200);
    expect(flow.body).toMatchObject({ status: 'profile', missingFields: ['gender'] });

    const done = await b.post(`/api/v1/public/flows/${start.body.flowId}/profile`).send({ firstName: 'Zara', lastName: 'Ahmed', gender: 'female' }).expect(200);
    const payload = JSON.parse(done.body.redirect.fields.user);
    expect(payload.user).toMatchObject({ firstName: 'Zara', avatarUrl: 'https://lh3.googleusercontent.com/a' });
    expect(payload.signin.provider).toBe('google');
    spy.mockRestore();
  });

  it('stops new sandbox users at the limit', async () => {
    const project = await setupProject('Tiny', { name: 'off', gender: false, dateOfBirth: 'off', mobileNumber: false, avatar: false, geolocation: false });
    await db('project_apps').where({ publishable_key: project.publishableKey }).update({ registration_limit: 1 });

    for (const [i, email] of ['one@example.com', 'two@example.com'].entries()) {
      const b = browser();
      const start = await b.post('/api/v1/public/flows').send({ publishableKey: project.publishableKey, referrer: REFERRER });
      const sent = await b.post(`/api/v1/public/flows/${start.body.flowId}/email`).send({ email });
      await b.post(`/api/v1/public/flows/${start.body.flowId}/verify`).send({ code: sent.body.sandboxCode }).expect(i === 0 ? 200 : 403);
    }
  });

  it('lets the customer list, export and chart their users', async () => {
    const project = await setupProject('Stats Shop', { name: 'full', gender: false, dateOfBirth: 'off', mobileNumber: false, avatar: false, geolocation: false });
    const b = browser();
    const start = await b.post('/api/v1/public/flows').send({ publishableKey: project.publishableKey, referrer: REFERRER });
    const sent = await b.post(`/api/v1/public/flows/${start.body.flowId}/email`).send({ email: 'csv@example.com' });
    await b.post(`/api/v1/public/flows/${start.body.flowId}/verify`).send({ code: sent.body.sandboxCode });
    await b.post(`/api/v1/public/flows/${start.body.flowId}/profile`).send({ fullName: '=HYPERLINK("x")' }).expect(200);

    const users = `${project.base}/apps/sandbox/users`;
    const list = await api().get(users).set(auth(project.token)).expect(200);
    expect(list.body).toMatchObject({ total: 1, users: [{ email: 'csv@example.com', signinCount: 1 }] });

    const csv = await api().get(`${users}/export`).set(auth(project.token)).expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain(`"'=HYPERLINK(""x"")"`);

    const stats = await api().get(`${users}/stats`).set(auth(project.token)).expect(200);
    expect(stats.body).toMatchObject({ totalUsers: 1, byProvider: { email: 1 } });
    expect(stats.body.daily[0]).toMatchObject({ signins: 1, signups: 1 });

    await api().delete(`${users}/${list.body.users[0].id}`).set(auth(project.token)).expect(204);
    const live = await api().get(`${project.base}/apps/live/users`).set(auth(project.token)).expect(200);
    expect(live.body.total).toBe(0);
  });
});

describe('captcha and location', () => {
  it('asks for Turnstile when the project turns it on and adds IP location', async () => {
    const { captcha } = await import('../src/lib/captcha.js');
    const { geo } = await import('../src/lib/geo.js');
    env.TURNSTILE_SITE_KEY = 'site-key';
    const project = await setupProject('Safe Shop', { name: 'off', gender: false, dateOfBirth: 'off', mobileNumber: false, avatar: false, geolocation: false });
    await api()
      .put(`${project.base}/settings/signin`)
      .set(auth(project.token))
      .send({ providers: { google: false, github: false, meta: false }, captcha: 'turnstile', twoFactor: 'off', passkeys: false })
      .expect(200);

    const verify = vi.spyOn(captcha, 'verify').mockImplementation(async (_p, token) => {
      if (token !== 'good') throw new HttpError(400, 'CAPTCHA_FAILED', 'Captcha check failed');
    });
    const lookup = vi.spyOn(geo, 'lookup').mockResolvedValue({ country: 'AE', region: 'Dubai', city: 'Dubai' });

    const b = browser();
    const start = await b.post('/api/v1/public/flows').send({ publishableKey: project.publishableKey, referrer: REFERRER });
    expect(start.body.project.captcha).toEqual({ provider: 'turnstile', siteKey: 'site-key' });

    const flow = `/api/v1/public/flows/${start.body.flowId}`;
    await b.post(`${flow}/email`).send({ email: 'bot@example.com', captchaToken: 'bad' }).expect(400);
    const sent = await b.post(`${flow}/email`).send({ email: 'human@example.com', captchaToken: 'good' }).expect(200);
    const done = await b.post(`${flow}/verify`).send({ code: sent.body.sandboxCode }).expect(200);
    expect(JSON.parse(done.body.redirect.fields.user).signin.location.ip).toMatchObject({ country: 'AE', city: 'Dubai' });

    verify.mockRestore();
    lookup.mockRestore();
  });
});

describe('profile messages', () => {
  it('says which fields are required instead of type errors', async () => {
    const { profileSchemaFor } = await import('../src/modules/signin/profile.js');
    const result = profileSchemaFor({ name: 'first_last', gender: false, dateOfBirth: 'year', mobileNumber: true, avatar: false, geolocation: false }).safeParse({});
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.message)).toEqual(['First name is required', 'Last name is required', 'Birth year is required', 'Mobile number is required']);
  });
});
