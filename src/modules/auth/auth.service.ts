import { randomInt } from 'node:crypto';
import type { z } from 'zod';
import { env } from '../../config/env.js';
import { db } from '../../db/knex.js';
import { badRequest, conflict, HttpError, notFound, unauthorized } from '../../lib/errors.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { signAccessToken } from '../../lib/jwt.js';
import { sendMail } from '../../lib/mailer.js';
import type { signupSchema, updateProfileSchema } from './auth.schemas.js';

const MINUTE = 60 * 1000;
const CODE_TTL = 10 * MINUTE;
const REFRESH_TOKEN_TTL = 30 * 24 * 60 * MINUTE;
const MAX_CODE_ATTEMPTS = 5;

export interface AccountRow {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  is_super_admin: boolean;
  email_verified_at: Date | null;
  last_login_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface ClientInfo {
  ip?: string;
  userAgent?: string;
}

export const toPublicAccount = (account: AccountRow) => ({
  id: account.id,
  email: account.email,
  firstName: account.first_name,
  lastName: account.last_name,
  isSuperAdmin: account.is_super_admin,
  emailVerified: Boolean(account.email_verified_at),
  createdAt: account.created_at,
});

const findAccountByEmail = (email: string) => db<AccountRow>('accounts').where({ email }).first();

export const findAccountById = (id: string) => db<AccountRow>('accounts').where({ id }).first();

const codeHash = (accountId: string, code: string) => sha256(`${accountId}:${code}`);

// Emails a 6-digit code and a magic link together. Either one signs the customer in.
async function sendSigninEmail(account: AccountRow, isSignup: boolean) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const link = randomToken();
  const expires_at = new Date(Date.now() + CODE_TTL);

  await db('account_tokens').where({ account_id: account.id }).whereNull('used_at').delete();
  await db('account_tokens').insert([
    { account_id: account.id, type: 'login_code', token_hash: codeHash(account.id, code), expires_at },
    { account_id: account.id, type: 'login_link', token_hash: sha256(link), expires_at },
  ]);

  await sendMail({
    to: account.email,
    subject: `${code} is your Get a Signin ${isSignup ? 'verification' : 'sign-in'} code`,
    text: `Hi ${account.first_name},\n\nYour code is ${code}\n\nOr sign in with one click:\n${env.APP_URL}/auth/verify?token=${link}\n\nThe code expires in 10 minutes. If this wasn't you, you can ignore this email.`,
  });
}

export async function signup(input: z.infer<typeof signupSchema>) {
  if (await findAccountByEmail(input.email)) {
    throw conflict('EMAIL_TAKEN', 'An account with this email already exists. Sign in instead.');
  }

  const [account] = await db<AccountRow>('accounts')
    .insert({
      email: input.email,
      first_name: input.firstName,
      last_name: input.lastName,
      is_super_admin: env.SUPER_ADMIN_EMAILS.includes(input.email),
    })
    .returning('*');

  await sendSigninEmail(account, true);
  return toPublicAccount(account);
}

export async function requestSigninCode(email: string) {
  const account = await findAccountByEmail(email);
  // Same answer whether or not the account exists, so emails can't be probed.
  if (account) await sendSigninEmail(account, false);
}

export async function verifyCode(email: string, code: string, client: ClientInfo) {
  const account = await findAccountByEmail(email);
  const row =
    account &&
    (await db('account_tokens')
      .where({ account_id: account.id, type: 'login_code' })
      .whereNull('used_at')
      .where('expires_at', '>', new Date())
      .first());
  if (!account || !row) throw badRequest('CODE_EXPIRED', 'This code has expired, ask for a new one');
  if (row.attempts >= MAX_CODE_ATTEMPTS) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Too many wrong codes. Ask for a new one.');

  if (row.token_hash !== codeHash(account.id, code)) {
    await db('account_tokens').where({ id: row.id }).increment('attempts', 1);
    throw badRequest('WRONG_CODE', 'That code is not right');
  }
  return completeSignin(account, client);
}

export async function verifyLink(token: string, client: ClientInfo) {
  const row = await db('account_tokens')
    .where({ token_hash: sha256(token), type: 'login_link' })
    .whereNull('used_at')
    .where('expires_at', '>', new Date())
    .first();
  if (!row) throw badRequest('INVALID_TOKEN', 'This link is invalid or has expired');

  const account = await findAccountById(row.account_id);
  if (!account) throw badRequest('INVALID_TOKEN', 'This link is invalid or has expired');
  return completeSignin(account, client);
}

async function completeSignin(account: AccountRow, client: ClientInfo) {
  await db('account_tokens').where({ account_id: account.id }).whereNull('used_at').update({ used_at: new Date() });
  const [updated] = await db<AccountRow>('accounts')
    .where({ id: account.id })
    .update({ email_verified_at: account.email_verified_at ?? new Date(), last_login_at: new Date() })
    .returning('*');
  return createSession(updated, client);
}

async function createSession(account: AccountRow, client: ClientInfo) {
  const refreshToken = randomToken(48);
  await db('sessions').insert({
    account_id: account.id,
    refresh_token_hash: sha256(refreshToken),
    ip: client.ip?.slice(0, 64),
    user_agent: client.userAgent?.slice(0, 512),
    expires_at: new Date(Date.now() + REFRESH_TOKEN_TTL),
  });

  const accessToken = signAccessToken({
    sub: account.id,
    email: account.email,
    isSuperAdmin: account.is_super_admin,
  });

  return { accessToken, refreshToken, account: toPublicAccount(account) };
}

export async function refresh(refreshToken: string, client: ClientInfo) {
  const session = await db('sessions')
    .where({ refresh_token_hash: sha256(refreshToken) })
    .whereNull('revoked_at')
    .where('expires_at', '>', new Date())
    .first();
  if (!session) throw unauthorized('Your session has expired, please sign in again');

  const account = await findAccountById(session.account_id);
  if (!account) throw unauthorized();

  // Refresh tokens are single use: the old one is revoked and a new one issued.
  await db('sessions').where({ id: session.id }).update({ revoked_at: new Date() });
  return createSession(account, client);
}

export async function logout(refreshToken: string) {
  await db('sessions')
    .where({ refresh_token_hash: sha256(refreshToken) })
    .whereNull('revoked_at')
    .update({ revoked_at: new Date() });
}

export async function getMe(accountId: string) {
  const account = await findAccountById(accountId);
  if (!account) throw notFound('Account not found');
  return toPublicAccount(account);
}

export async function updateProfile(accountId: string, input: z.infer<typeof updateProfileSchema>) {
  const [account] = await db<AccountRow>('accounts')
    .where({ id: accountId })
    .update({
      ...(input.firstName !== undefined && { first_name: input.firstName }),
      ...(input.lastName !== undefined && { last_name: input.lastName }),
      updated_at: new Date(),
    })
    .returning('*');
  if (!account) throw notFound('Account not found');
  return toPublicAccount(account);
}
