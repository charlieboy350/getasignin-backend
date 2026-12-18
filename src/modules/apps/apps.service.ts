import type { Knex } from 'knex';
import type { z } from 'zod';
import { db } from '../../db/knex.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { generateAppKeys, hashSecretKey, randomToken, type Environment } from '../../lib/crypto.js';
import type { updateAppSchema } from './apps.schemas.js';
import { hasVerificationRecord, VERIFICATION_PREFIX } from './domainVerifier.js';

export const SANDBOX_REGISTRATION_LIMIT = 100;

interface AppRow {
  id: string;
  project_id: string;
  environment: Environment;
  publishable_key: string;
  secret_key_hash: string;
  secret_key_last4: string;
  allowed_domain: string | null;
  domain_verification_token: string;
  domain_verified_at: Date | null;
  redirect_url: string | null;
  registration_limit: number | null;
  is_enabled: boolean;
  created_at: Date;
  updated_at: Date;
}

const toApp = (row: AppRow) => ({
  id: row.id,
  environment: row.environment,
  publishableKey: row.publishable_key,
  secretKeyHint: `sk_${row.environment === 'live' ? 'live' : 'test'}_...${row.secret_key_last4}`,
  allowedDomain: row.allowed_domain,
  domainVerification: {
    verified: Boolean(row.domain_verified_at),
    verifiedAt: row.domain_verified_at,
    txtRecord: `${VERIFICATION_PREFIX}${row.domain_verification_token}`,
  },
  redirectUrl: row.redirect_url,
  registrationLimit: row.registration_limit,
  isEnabled: row.is_enabled,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

async function newKeyColumns(environment: Environment) {
  const { publishableKey, secretKey } = generateAppKeys(environment);
  return {
    secretKey,
    columns: {
      publishable_key: publishableKey,
      secret_key_hash: await hashSecretKey(secretKey),
      secret_key_last4: secretKey.slice(-4),
    },
  };
}

// Secret keys are only returned here, once. After that only a hint is shown.
export async function createAppsForProject(trx: Knex.Transaction, projectId: string) {
  const apps = [];
  for (const environment of ['sandbox', 'live'] as const) {
    const { secretKey, columns } = await newKeyColumns(environment);
    const [row] = await trx<AppRow>('project_apps')
      .insert({
        project_id: projectId,
        environment,
        ...columns,
        domain_verification_token: randomToken(24),
        registration_limit: environment === 'sandbox' ? SANDBOX_REGISTRATION_LIMIT : null,
        is_enabled: environment === 'sandbox',
      })
      .returning('*');
    apps.push({ ...toApp(row), secretKey });
  }
  return apps;
}

export async function listApps(projectId: string) {
  const rows = await db<AppRow>('project_apps').where({ project_id: projectId }).orderBy('environment');
  return rows.map(toApp);
}

async function getAppRow(projectId: string, environment: Environment) {
  const row = await db<AppRow>('project_apps').where({ project_id: projectId, environment }).first();
  if (!row) throw notFound('App not found');
  return row;
}

const isOnDomain = (url: string, domain: string) => {
  const host = new URL(url).hostname;
  return host === domain || host.endsWith(`.${domain}`);
};

export async function updateApp(projectId: string, environment: Environment, input: z.infer<typeof updateAppSchema>) {
  const app = await getAppRow(projectId, environment);

  const domainChanged = input.allowedDomain !== undefined && input.allowedDomain !== app.allowed_domain;
  const domain = input.allowedDomain ?? app.allowed_domain;
  const redirectUrl = input.redirectUrl ?? app.redirect_url;
  const domainVerified = domainChanged ? false : Boolean(app.domain_verified_at);

  if (environment === 'live' && domain === 'localhost') {
    throw badRequest('LOCALHOST_NOT_ALLOWED', 'Live apps need a real domain. Use the sandbox app for localhost.');
  }
  if (redirectUrl && !domain) {
    throw badRequest('DOMAIN_REQUIRED', 'Set the website domain before the redirect URL');
  }
  if (redirectUrl && domain && !isOnDomain(redirectUrl, domain)) {
    throw badRequest('REDIRECT_NOT_ON_DOMAIN', `Redirect URL must be on ${domain}`);
  }
  if (environment === 'live' && redirectUrl && !redirectUrl.startsWith('https://')) {
    throw badRequest('HTTPS_REQUIRED', 'Live redirect URLs must use https');
  }

  let isEnabled = input.isEnabled ?? app.is_enabled;
  if (environment === 'live' && isEnabled && (!domainVerified || !redirectUrl)) {
    if (input.isEnabled) {
      throw badRequest('LIVE_NOT_READY', 'Verify your domain and set a redirect URL before switching live on');
    }
    isEnabled = false;
  }

  const [row] = await db<AppRow>('project_apps')
    .where({ id: app.id })
    .update({
      allowed_domain: domain,
      redirect_url: redirectUrl,
      is_enabled: isEnabled,
      ...(domainChanged && { domain_verified_at: null, domain_verification_token: randomToken(24) }),
      updated_at: new Date(),
    })
    .returning('*');
  return toApp(row);
}

export async function rotateSecret(projectId: string, environment: Environment) {
  const app = await getAppRow(projectId, environment);
  const { secretKey, columns } = await newKeyColumns(environment);
  const [row] = await db<AppRow>('project_apps')
    .where({ id: app.id })
    .update({
      secret_key_hash: columns.secret_key_hash,
      secret_key_last4: columns.secret_key_last4,
      updated_at: new Date(),
    })
    .returning('*');
  return { ...toApp(row), secretKey };
}

export async function verifyDomain(projectId: string, environment: Environment) {
  const app = await getAppRow(projectId, environment);
  if (!app.allowed_domain) throw badRequest('DOMAIN_REQUIRED', 'Set the website domain first');

  if (!(await hasVerificationRecord(app.allowed_domain, app.domain_verification_token))) {
    throw badRequest(
      'DOMAIN_NOT_VERIFIED',
      `We couldn't find the TXT record on ${app.allowed_domain}. DNS changes can take a few minutes.`,
    );
  }

  const [row] = await db<AppRow>('project_apps')
    .where({ id: app.id })
    .update({ domain_verified_at: new Date(), updated_at: new Date() })
    .returning('*');
  return toApp(row);
}
