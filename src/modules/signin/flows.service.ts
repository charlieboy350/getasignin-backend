import { randomInt } from 'node:crypto';
import { env } from '../../config/env.js';
import { db } from '../../db/knex.js';
import { checkSecretKey, randomToken, sha256 } from '../../lib/crypto.js';
import { badRequest, forbidden, HttpError, notFound, unauthorized } from '../../lib/errors.js';
import { captcha, captchaSiteKey } from '../../lib/captcha.js';
import { geo, type IpLocation } from '../../lib/geo.js';
import { sendMail } from '../../lib/mailer.js';
import { parse } from '../../lib/validate.js';
import type { Branding, ProfileForm, SigninSettings } from '../projects/projects.schemas.js';
import { google, googleAuthUrl, isGoogleConfigured, type GoogleProfile } from './google.js';
import { identityFromSession, upsertVerifiedIdentity, type IdentityRow } from './identity.service.js';
import { missingProfileFields, profileSchemaFor, toProfileColumns, type EndUserProfileColumns } from './profile.js';

const MINUTE = 60 * 1000;
const FLOW_TTL = 30 * MINUTE;
const CODE_TTL = 10 * MINUTE;
const AUTH_CODE_TTL = 5 * MINUTE;
const MAX_CODE_ATTEMPTS = 5;
const MAX_CODES_SENT = 5;

type FlowStatus = 'email' | 'code_sent' | 'consent' | 'profile' | 'complete';
type Provider = 'email' | 'google';

export interface Client {
  ip?: string;
  userAgent?: string;
  location: IpLocation | null;
  identityToken?: string;
}

interface AppContext {
  app_id: string;
  environment: 'sandbox' | 'live';
  is_enabled: boolean;
  allowed_domain: string | null;
  redirect_url: string | null;
  registration_limit: number | null;
  secret_key_hash: string;
  project_id: string;
  branding: Branding;
  signin_settings: SigninSettings;
  profile_form: ProfileForm;
}

interface FlowRow {
  id: string;
  app_id: string;
  status: FlowStatus;
  referrer: string | null;
  client_state: string | null;
  ip: string | null;
  user_agent: string | null;
  email: string | null;
  identity_id: string | null;
  end_user_id: string | null;
  provider: Provider | null;
  code_hash: string | null;
  magic_token_hash: string | null;
  code_attempts: number;
  codes_sent: number;
  code_expires_at: Date | null;
  oauth_state: string | null;
  geolocation: { latitude: number; longitude: number; accuracy?: number } | null;
  expires_at: Date;
  completed_at: Date | null;
}

interface EndUserRow extends EndUserProfileColumns {
  id: string;
  app_id: string;
  identity_id: string;
  email: string;
  first_provider: Provider;
  last_provider: Provider;
  signin_count: number;
  last_ip: string | null;
  last_location: unknown;
  first_signup_at: Date;
  last_signin_at: Date | null;
  updated_at: Date;
}

const appContext = () =>
  db('project_apps')
    .join('projects', 'projects.id', 'project_apps.project_id')
    .select(
      'project_apps.id as app_id',
      'project_apps.environment',
      'project_apps.is_enabled',
      'project_apps.allowed_domain',
      'project_apps.redirect_url',
      'project_apps.registration_limit',
      'project_apps.secret_key_hash',
      'projects.id as project_id',
      'projects.branding',
      'projects.signin_settings',
      'projects.profile_form',
    );

const hostIsOnDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

function referrerHost(referrer: string | undefined) {
  if (!referrer) return null;
  try {
    return new URL(referrer).hostname.toLowerCase();
  } catch {
    return null;
  }
}

async function loadFlow(flowId: string) {
  const flow = await db<FlowRow>('signin_flows').where({ id: flowId }).first();
  if (!flow) throw notFound('This sign-in link is not valid');
  if (flow.status === 'complete') throw new HttpError(410, 'FLOW_COMPLETED', 'This sign-in is already finished');
  if (flow.expires_at < new Date()) throw new HttpError(410, 'FLOW_EXPIRED', 'This sign-in has expired, please start again');

  const app = (await appContext().where('project_apps.id', flow.app_id).first()) as AppContext;
  return { flow, app };
}

const updateFlow = (id: string, values: Partial<FlowRow>) =>
  db<FlowRow>('signin_flows').where({ id }).update(values).returning('*').then(([row]) => row);

const maskEmail = (email: string) => email.replace(/^(.)(.*)(@.*)$/, (_m, a, b, c) => `${a}${'*'.repeat(Math.min(b.length, 6))}${c}`);

function publicConfig(app: AppContext) {
  return {
    environment: app.environment,
    branding: app.branding,
    methods: {
      getasignin: true,
      google: app.signin_settings.providers.google && isGoogleConfigured(),
    },
    captcha: { provider: app.signin_settings.captcha, siteKey: captchaSiteKey(app.signin_settings.captcha) },
    profileForm: app.profile_form,
  };
}

async function view(flow: FlowRow, app: AppContext, extra: Record<string, unknown> = {}) {
  let missingFields: string[] = [];
  if (flow.status === 'profile' && flow.end_user_id) {
    const user = await db<EndUserRow>('end_users').where({ id: flow.end_user_id }).first();
    if (user) missingFields = missingProfileFields(app.profile_form, user);
  }

  return {
    flowId: flow.id,
    status: flow.status,
    project: publicConfig(app),
    email: flow.email,
    ...(flow.status === 'profile' && { missingFields }),
    ...extra,
  };
}

export async function startFlow(input: { publishableKey: string; referrer?: string; state?: string }, client: Client) {
  const app = (await appContext().where('project_apps.publishable_key', input.publishableKey).first()) as AppContext | undefined;
  if (!app) throw badRequest('INVALID_KEY', 'This sign-in button is not set up correctly');
  if (!app.is_enabled) throw forbidden(`The ${app.environment} app for this project is switched off`);
  if (!app.redirect_url || !app.allowed_domain) {
    throw badRequest('APP_NOT_READY', 'The website owner still needs to set a domain and redirect URL');
  }

  // Referrer is saved even when it fails, so customers can see blocked attempts.
  const host = referrerHost(input.referrer);
  const blocked = !host || !hostIsOnDomain(host, app.allowed_domain);

  const identity = blocked ? undefined : await identityFromSession(client.identityToken);
  const [flow] = await db<FlowRow>('signin_flows')
    .insert({
      app_id: app.app_id,
      status: identity ? 'consent' : 'email',
      referrer: input.referrer?.slice(0, 2048) ?? null,
      client_state: input.state?.slice(0, 512) ?? null,
      ip: client.ip?.slice(0, 64),
      user_agent: client.userAgent?.slice(0, 512),
      email: identity?.email ?? null,
      expires_at: new Date(Date.now() + (blocked ? 0 : FLOW_TTL)),
    })
    .returning('*');

  if (blocked) {
    throw forbidden(`Sign-in is only allowed from ${app.allowed_domain}`);
  }
  return view(flow, app);
}

export async function getFlow(flowId: string) {
  const { flow, app } = await loadFlow(flowId);
  return view(flow, app);
}

export async function sendEmailCode(flowId: string, email: string, captchaToken: string | undefined, client: Client) {
  const { flow, app } = await loadFlow(flowId);
  await captcha.verify(app.signin_settings.captcha, captchaToken, client.ip);
  if (flow.identity_id && flow.status !== 'consent') throw badRequest('ALREADY_VERIFIED', 'This email is already verified');
  if (flow.codes_sent >= MAX_CODES_SENT) {
    throw new HttpError(429, 'TOO_MANY_CODES', 'Too many codes sent. Please start the sign-in again.');
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const magicToken = randomToken(32);
  const updated = await updateFlow(flow.id, {
    status: 'code_sent',
    email,
    identity_id: null,
    provider: 'email',
    code_hash: sha256(`${flow.id}:${code}`),
    magic_token_hash: sha256(magicToken),
    code_attempts: 0,
    codes_sent: flow.codes_sent + 1,
    code_expires_at: new Date(Date.now() + CODE_TTL),
  });

  const title = app.branding.title;
  await sendMail({
    to: email,
    subject: `${code} is your ${title} sign-in code`,
    text: `Your sign-in code for ${title} is ${code}\n\nOr sign in with one click:\n${env.APP_URL}/signin/verify?token=${magicToken}\n\nThe code expires in 10 minutes. If you didn't try to sign in, you can ignore this email.\n\nSecured by Get a Signin`,
  });

  // Sandbox shows the code straight away so developers can test without opening their inbox.
  return view(updated, app, app.environment === 'sandbox' ? { sandboxCode: code } : {});
}

async function onIdentityVerified(flow: FlowRow, app: AppContext, identity: IdentityRow, provider: Provider, client: Client, prefill: Partial<EndUserProfileColumns> = {}) {
  const updated = await updateFlow(flow.id, {
    identity_id: identity.id,
    email: identity.email,
    provider,
    code_hash: null,
    magic_token_hash: null,
  });
  return advance(updated, app, client, prefill);
}

export async function verifyCode(flowId: string, code: string, client: Client) {
  const { flow, app } = await loadFlow(flowId);
  if (flow.status !== 'code_sent' || !flow.code_hash || !flow.email) throw badRequest('NO_CODE', 'Ask for a code first');
  if (flow.code_expires_at! < new Date()) throw badRequest('CODE_EXPIRED', 'This code has expired, ask for a new one');
  if (flow.code_attempts >= MAX_CODE_ATTEMPTS) {
    throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Too many wrong codes. Ask for a new one.');
  }

  if (sha256(`${flow.id}:${code}`) !== flow.code_hash) {
    await db('signin_flows').where({ id: flow.id }).increment('code_attempts', 1);
    const left = MAX_CODE_ATTEMPTS - flow.code_attempts - 1;
    throw badRequest('WRONG_CODE', left > 0 ? `That code is not right. ${left} tries left.` : 'That code is not right.');
  }

  const identity = await upsertVerifiedIdentity(flow.email);
  return { identity, result: await onIdentityVerified(flow, app, identity, 'email', client) };
}

export async function verifyMagicLink(token: string, client: Client) {
  const row = await db<FlowRow>('signin_flows').where({ magic_token_hash: sha256(token) }).first();
  if (!row || row.status !== 'code_sent' || row.code_expires_at! < new Date()) {
    throw badRequest('INVALID_TOKEN', 'This link is invalid or has expired');
  }
  const { flow, app } = await loadFlow(row.id);
  const identity = await upsertVerifiedIdentity(flow.email!);
  return { identity, result: await onIdentityVerified(flow, app, identity, 'email', client) };
}

export async function allow(flowId: string, client: Client) {
  const { flow, app } = await loadFlow(flowId);
  if (flow.status !== 'consent') throw badRequest('NOT_WAITING_FOR_CONSENT', 'Nothing to allow right now');

  const identity = await identityFromSession(client.identityToken);
  if (!identity || identity.email !== flow.email) throw unauthorized('Please verify your email again');

  const updated = await updateFlow(flow.id, { identity_id: identity.id, provider: 'email' });
  return advance(updated, app, client);
}

export async function googleStart(flowId: string) {
  const { flow, app } = await loadFlow(flowId);
  if (!app.signin_settings.providers.google) throw badRequest('GOOGLE_DISABLED', 'Google sign-in is off for this project');

  const state = randomToken(24);
  await updateFlow(flow.id, { oauth_state: state });
  return googleAuthUrl(`${flow.id}.${state}`);
}

export async function googleCallback(state: string, code: string, client: Client) {
  const [flowId, nonce] = state.split('.');
  const { flow, app } = await loadFlow(flowId);
  if (!flow.oauth_state || flow.oauth_state !== nonce) throw badRequest('INVALID_STATE', 'Google sign-in could not be checked');
  await updateFlow(flow.id, { oauth_state: null });

  const profile: GoogleProfile = await google.fetchProfile(code);
  if (!profile.emailVerified) throw badRequest('EMAIL_NOT_VERIFIED', 'Your Google email is not verified');

  const identity = await upsertVerifiedIdentity(profile.email, profile.sub);
  const prefill = {
    first_name: profile.givenName ?? null,
    last_name: profile.familyName ?? null,
    full_name: profile.name ?? null,
    avatar_url: profile.picture ?? null,
  };
  return { identity, flowId: flow.id, result: await onIdentityVerified(flow, app, identity, 'google', client, prefill) };
}

export async function saveLocation(flowId: string, geolocation: FlowRow['geolocation']) {
  const { flow, app } = await loadFlow(flowId);
  if (!app.profile_form.geolocation) throw badRequest('GEOLOCATION_DISABLED', 'Location is not collected for this project');
  await updateFlow(flow.id, { geolocation });
  return { saved: true };
}

export async function submitProfile(flowId: string, body: unknown, client: Client) {
  const { flow, app } = await loadFlow(flowId);
  if (flow.status !== 'profile' || !flow.end_user_id) throw badRequest('NOT_WAITING_FOR_PROFILE', 'Nothing to fill in right now');

  const input = parse(profileSchemaFor(app.profile_form), body);
  await db('end_users')
    .where({ id: flow.end_user_id })
    .update({ ...toProfileColumns(input), updated_at: new Date() });
  return advance(flow, app, client);
}

// Moves a verified flow on: creates the end user if needed, asks for missing profile fields, then finishes.
async function advance(flow: FlowRow, app: AppContext, client: Client, prefill: Partial<EndUserProfileColumns> = {}) {
  let user = await db<EndUserRow>('end_users').where({ app_id: app.app_id, identity_id: flow.identity_id! }).first();
  const isNewUser = !user || user.signin_count === 0;

  if (!user) {
    if (app.registration_limit !== null) {
      const count = Number((await db('end_users').where({ app_id: app.app_id }).count({ n: '*' }).first())?.n ?? 0);
      if (count >= app.registration_limit) {
        throw forbidden(`This sandbox has reached its limit of ${app.registration_limit} users. Use the live app for real users.`);
      }
    }
    [user] = await db<EndUserRow>('end_users')
      .insert({
        app_id: app.app_id,
        identity_id: flow.identity_id!,
        email: flow.email!,
        first_provider: flow.provider!,
        last_provider: flow.provider!,
        ...Object.fromEntries(Object.entries(prefill).filter(([, v]) => v)),
      })
      .returning('*');
  }

  if (flow.end_user_id !== user.id) flow = await updateFlow(flow.id, { end_user_id: user.id });

  if (missingProfileFields(app.profile_form, user).length) {
    const updated = await updateFlow(flow.id, { status: 'profile' });
    return view(updated, app, { prefill: toPublicProfile(user, app.profile_form) });
  }

  return finish(flow, app, user, isNewUser, client);
}

function toPublicProfile(user: EndUserRow, form: ProfileForm) {
  return {
    ...(form.name === 'first_last' && { firstName: user.first_name, lastName: user.last_name }),
    ...(form.name === 'full' && { fullName: user.full_name }),
    ...(form.gender && { gender: user.gender }),
    ...(form.dateOfBirth !== 'off' && { dateOfBirth: user.date_of_birth }),
    ...(form.mobileNumber && { mobileNumber: user.mobile_number }),
    ...(form.avatar && { avatarUrl: user.avatar_url }),
  };
}

async function finish(flow: FlowRow, app: AppContext, user: EndUserRow, isNewUser: boolean, client: Client) {
  const now = new Date();
  const location = {
    ip: client.location ?? (await geo.lookup(client.ip)),
    browser: flow.geolocation,
  };

  const [updatedUser] = await db<EndUserRow>('end_users')
    .where({ id: user.id })
    .update({
      signin_count: user.signin_count + 1,
      last_signin_at: now,
      last_provider: flow.provider!,
      last_ip: client.ip?.slice(0, 64) ?? null,
      last_location: location,
      updated_at: now,
    })
    .returning('*');

  await db('signin_events').insert({
    app_id: app.app_id,
    end_user_id: user.id,
    is_signup: isNewUser,
    provider: flow.provider,
    ip: client.ip?.slice(0, 64),
    user_agent: client.userAgent?.slice(0, 512),
    referrer: flow.referrer,
    location,
  });

  const payload = {
    user: {
      id: updatedUser.id,
      email: updatedUser.email,
      emailVerified: true,
      ...toPublicProfile(updatedUser, app.profile_form),
    },
    signin: {
      provider: flow.provider,
      isNewUser,
      at: now,
      previousSigninAt: user.last_signin_at,
      firstSignupAt: updatedUser.first_signup_at,
      signinCount: updatedUser.signin_count,
      ip: client.ip ?? null,
      userAgent: client.userAgent ?? null,
      location,
      referrer: flow.referrer,
    },
    environment: app.environment,
  };

  const code = randomToken(32);
  await db('auth_codes').insert({
    app_id: app.app_id,
    code_hash: sha256(code),
    payload,
    expires_at: new Date(Date.now() + AUTH_CODE_TTL),
  });
  const completed = await updateFlow(flow.id, { status: 'complete', completed_at: now });

  return view(completed, app, {
    redirect: {
      url: app.redirect_url,
      method: 'POST',
      fields: {
        code,
        user: JSON.stringify(payload),
        ...(flow.client_state && { state: flow.client_state }),
      },
    },
  });
}

// Server to server: the customer's backend trades the posted code for trusted user data, using its secret key.
export async function exchangeCode(code: string, secretKey: string) {
  const row = await db('auth_codes').where({ code_hash: sha256(code) }).first();
  if (!row || row.used_at || row.expires_at < new Date()) throw badRequest('INVALID_CODE', 'This code is invalid, used or expired');

  const app = await db('project_apps').where({ id: row.app_id }).first('secret_key_hash');
  if (!app || !(await checkSecretKey(secretKey, app.secret_key_hash))) throw unauthorized('Secret key does not match this app');

  const used = await db('auth_codes').where({ id: row.id }).whereNull('used_at').update({ used_at: new Date() });
  if (!used) throw badRequest('INVALID_CODE', 'This code is invalid, used or expired');
  return row.payload;
}
