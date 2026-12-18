import { describe, expect, it, vi } from 'vitest';
import * as verifier from '../src/modules/apps/domainVerifier.js';
import { api, auth, createProject, signupAndLogin } from './helpers.js';

describe('projects', () => {
  it('creates a project with sandbox and live apps and shows secrets once', async () => {
    const { token } = await signupAndLogin();
    const { project, apps } = await createProject(token);

    expect(project).toMatchObject({ name: 'My Shop', role: 'owner', businessType: 'ecommerce' });
    expect(project.branding.title).toBe('My Shop');

    const sandbox = apps.find((a: { environment: string }) => a.environment === 'sandbox');
    const live = apps.find((a: { environment: string }) => a.environment === 'live');
    expect(sandbox.secretKey).toMatch(/^sk_test_[0-9a-f]{96}$/);
    expect(live.publishableKey).toMatch(/^pk_live_/);
    expect(sandbox).toMatchObject({ isEnabled: true, registrationLimit: 100 });
    expect(live).toMatchObject({ isEnabled: false, registrationLimit: null });

    const fetched = await api().get(`/api/v1/projects/${project.id}`).set(auth(token)).expect(200);
    expect(fetched.body.apps[0].secretKey).toBeUndefined();
    expect(fetched.body.apps[0].secretKeyHint).toMatch(/\.\.\.\w{4}$/);
  });

  it('rejects gambling businesses', async () => {
    const { token } = await signupAndLogin();
    const res = await api().post('/api/v1/projects').set(auth(token)).send({ name: 'Bets', businessType: 'gambling' }).expect(400);
    expect(res.body.error.details[0].message).toMatch(/Gambling/);
  });

  it('validates and saves branding, sign-in and profile form settings', async () => {
    const { token } = await signupAndLogin();
    const { project } = await createProject(token);
    const base = `/api/v1/projects/${project.id}/settings`;

    await api().put(`${base}/branding`).set(auth(token)).send({ title: 'Shop', themeColor: 'blue' }).expect(400);
    const branding = await api()
      .put(`${base}/branding`)
      .set(auth(token))
      .send({ title: 'Shop', themeColor: '#112233', logoUrl: null, privacyUrl: 'https://shop.com/privacy', termsUrl: 'https://shop.com/terms' })
      .expect(200);
    expect(branding.body.project.branding.themeColor).toBe('#112233');

    const signin = await api()
      .put(`${base}/signin`)
      .set(auth(token))
      .send({ providers: { google: true, github: true, meta: false }, captcha: 'turnstile', twoFactor: 'optional', passkeys: true })
      .expect(200);
    expect(signin.body.project.signinSettings.captcha).toBe('turnstile');

    const form = await api()
      .put(`${base}/profile-form`)
      .set(auth(token))
      .send({ name: 'full', gender: true, dateOfBirth: 'year', mobileNumber: true, avatar: false, geolocation: true })
      .expect(200);
    expect(form.body.project.profileForm.dateOfBirth).toBe('year');
  });

  it('hides projects from people who are not members', async () => {
    const owner = await signupAndLogin();
    const stranger = await signupAndLogin('other@example.com', 'Other');
    const { project } = await createProject(owner.token);

    await api().get(`/api/v1/projects/${project.id}`).set(auth(stranger.token)).expect(404);
    const list = await api().get('/api/v1/projects').set(auth(stranger.token)).expect(200);
    expect(list.body.projects).toEqual([]);
  });

  it('locks apps to a domain and only switches live on after verification', async () => {
    const { token } = await signupAndLogin();
    const { project } = await createProject(token);
    const live = `/api/v1/projects/${project.id}/apps/live`;

    await api().patch(live).set(auth(token)).send({ allowedDomain: 'localhost' }).expect(400);
    await api().patch(live).set(auth(token)).send({ allowedDomain: 'https://Shop.com/', redirectUrl: 'https://evil.com/cb' }).expect(400);

    const updated = await api()
      .patch(live)
      .set(auth(token))
      .send({ allowedDomain: 'https://Shop.com/', redirectUrl: 'https://app.shop.com/auth/callback' })
      .expect(200);
    expect(updated.body.app.allowedDomain).toBe('shop.com');

    const notReady = await api().patch(live).set(auth(token)).send({ isEnabled: true }).expect(400);
    expect(notReady.body.error.code).toBe('LIVE_NOT_READY');

    const spy = vi.spyOn(verifier, 'hasVerificationRecord').mockResolvedValueOnce(false);
    await api().post(`${live}/verify-domain`).set(auth(token)).expect(400);
    spy.mockResolvedValueOnce(true);
    await api().post(`${live}/verify-domain`).set(auth(token)).expect(200);

    const enabled = await api().patch(live).set(auth(token)).send({ isEnabled: true }).expect(200);
    expect(enabled.body.app.isEnabled).toBe(true);

    const moved = await api().patch(live).set(auth(token)).send({ allowedDomain: 'newshop.com', redirectUrl: 'https://newshop.com/cb' }).expect(200);
    expect(moved.body.app).toMatchObject({ isEnabled: false, domainVerification: { verified: false } });
    spy.mockRestore();
  });

  it('rotates a secret key', async () => {
    const { token } = await signupAndLogin();
    const { project, apps } = await createProject(token);
    const res = await api().post(`/api/v1/projects/${project.id}/apps/sandbox/rotate-secret`).set(auth(token)).expect(200);
    expect(res.body.app.secretKey).not.toBe(apps[0].secretKey);
    await api().post(`/api/v1/projects/${project.id}/apps/staging/rotate-secret`).set(auth(token)).expect(400);
  });
});

describe('irritation and security scores', () => {
  it('scores the default form and previews a stricter one', async () => {
    const { token } = await signupAndLogin();
    const { project } = await createProject(token);
    expect(project.formScore).toMatchObject({ security: 40, irritation: 15 });

    const strict = await api()
      .post(`/api/v1/projects/${project.id}/settings/score`)
      .set(auth(token))
      .send({
        signinSettings: { providers: { google: false, github: false, meta: false }, captcha: 'recaptcha', twoFactor: 'required', passkeys: true },
        profileForm: { name: 'first_last', gender: true, dateOfBirth: 'day_month_year', mobileNumber: true, avatar: true, geolocation: true },
      })
      .expect(200);
    expect(strict.body.security).toBeGreaterThan(project.formScore.security);
    expect(strict.body.irritation).toBeGreaterThan(project.formScore.irritation);
    expect(strict.body.factors.length).toBeGreaterThan(5);
  });
});
