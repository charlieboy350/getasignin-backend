import type { z } from 'zod';
import { env } from '../../config/env.js';
import { db } from '../../db/knex.js';
import { badRequest, conflict, HttpError, notFound, unauthorized } from '../../lib/errors.js';
import { checkPassword, hashPassword, randomToken, sha256 } from '../../lib/crypto.js';
import { signAccessToken } from '../../lib/jwt.js';
import { sendMail } from '../../lib/mailer.js';
import type { signupSchema, updateProfileSchema } from './auth.schemas.js';

const HOUR = 60 * 60 * 1000;
const VERIFY_EMAIL_TTL = 24 * HOUR;
const RESET_PASSWORD_TTL = 1 * HOUR;
const REFRESH_TOKEN_TTL = 30 * 24 * HOUR;

type TokenType = 'verify_email' | 'reset_password';

export interface AccountRow {
  id: string;
  email: string;
  password_hash: string;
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

const findAccountByEmail = (email: string) =>
  db<AccountRow>('accounts').where({ email }).first();

export const findAccountById = (id: string) => db<AccountRow>('accounts').where({ id }).first();

async function createAccountToken(accountId: string, type: TokenType, ttl: number) {
  const token = randomToken();
  await db('account_tokens').where({ account_id: accountId, type }).whereNull('used_at').delete();
  await db('account_tokens').insert({
    account_id: accountId,
    type,
    token_hash: sha256(token),
    expires_at: new Date(Date.now() + ttl),
  });
  return token;
}

async function useAccountToken(token: string, type: TokenType) {
  const row = await db('account_tokens')
    .where({ token_hash: sha256(token), type })
    .whereNull('used_at')
    .where('expires_at', '>', new Date())
    .first();
  if (!row) throw badRequest('INVALID_TOKEN', 'This link is invalid or has expired');

  await db('account_tokens').where({ id: row.id }).update({ used_at: new Date() });
  return row.account_id as string;
}

async function sendVerificationEmail(account: AccountRow) {
  const token = await createAccountToken(account.id, 'verify_email', VERIFY_EMAIL_TTL);
  await sendMail({
    to: account.email,
    subject: 'Verify your email for Get a Signin',
    text: `Hi ${account.first_name},\n\nConfirm your email by opening this link:\n${env.APP_URL}/verify-email?token=${token}\n\nThe link expires in 24 hours.`,
  });
}

export async function signup(input: z.infer<typeof signupSchema>) {
  if (await findAccountByEmail(input.email)) {
    throw conflict('EMAIL_TAKEN', 'An account with this email already exists');
  }

  const [account] = await db<AccountRow>('accounts')
    .insert({
      email: input.email,
      password_hash: await hashPassword(input.password),
      first_name: input.firstName,
      last_name: input.lastName,
      is_super_admin: env.SUPER_ADMIN_EMAILS.includes(input.email),
    })
    .returning('*');

  await sendVerificationEmail(account);
  return toPublicAccount(account);
}

export async function verifyEmail(token: string) {
  const accountId = await useAccountToken(token, 'verify_email');
  await db('accounts')
    .where({ id: accountId })
    .whereNull('email_verified_at')
    .update({ email_verified_at: new Date(), updated_at: new Date() });
}

export async function resendVerification(email: string) {
  const account = await findAccountByEmail(email);
  // Same answer whether or not the account exists, so emails can't be probed.
  if (account && !account.email_verified_at) await sendVerificationEmail(account);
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

export async function login(email: string, password: string, client: ClientInfo) {
  const account = await findAccountByEmail(email);
  if (!account || !(await checkPassword(password, account.password_hash))) {
    throw unauthorized('Email or password is incorrect');
  }
  if (!account.email_verified_at) {
    throw new HttpError(403, 'EMAIL_NOT_VERIFIED', 'Please verify your email before signing in');
  }

  await db('accounts').where({ id: account.id }).update({ last_login_at: new Date() });
  return createSession(account, client);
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

export async function forgotPassword(email: string) {
  const account = await findAccountByEmail(email);
  if (!account) return;

  const token = await createAccountToken(account.id, 'reset_password', RESET_PASSWORD_TTL);
  await sendMail({
    to: account.email,
    subject: 'Reset your Get a Signin password',
    text: `Hi ${account.first_name},\n\nReset your password with this link:\n${env.APP_URL}/reset-password?token=${token}\n\nThe link expires in 1 hour. If you didn't ask for this, you can ignore this email.`,
  });
}

export async function resetPassword(token: string, password: string) {
  const accountId = await useAccountToken(token, 'reset_password');
  await db('accounts')
    .where({ id: accountId })
    .update({ password_hash: await hashPassword(password), updated_at: new Date() });
  await db('sessions').where({ account_id: accountId }).whereNull('revoked_at').update({ revoked_at: new Date() });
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

export async function changePassword(accountId: string, currentPassword: string, newPassword: string) {
  const account = await findAccountById(accountId);
  if (!account) throw notFound('Account not found');
  if (!(await checkPassword(currentPassword, account.password_hash))) {
    throw badRequest('WRONG_PASSWORD', 'Current password is incorrect');
  }
  await db('accounts')
    .where({ id: accountId })
    .update({ password_hash: await hashPassword(newPassword), updated_at: new Date() });
}
