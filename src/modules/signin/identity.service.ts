import { db } from '../../db/knex.js';
import { randomToken, sha256 } from '../../lib/crypto.js';

export const IDENTITY_COOKIE = 'gas_identity';
export const IDENTITY_SESSION_TTL = 180 * 24 * 60 * 60 * 1000;

export interface IdentityRow {
  id: string;
  email: string;
  google_sub: string | null;
  email_verified_at: Date;
}

// Called once an email is proven (by code, link or Google). Verification is stored once per email, for every project.
export async function upsertVerifiedIdentity(email: string, googleSub?: string) {
  const existing = await db<IdentityRow>('identities').where({ email }).first();
  if (existing) {
    if (googleSub && !existing.google_sub) {
      await db('identities').where({ id: existing.id }).update({ google_sub: googleSub, updated_at: new Date() });
    }
    return existing;
  }

  const [identity] = await db<IdentityRow>('identities')
    .insert({ email, google_sub: googleSub ?? null, email_verified_at: new Date() })
    .returning('*');
  return identity;
}

export async function createIdentitySession(identityId: string, client: { ip?: string; userAgent?: string }) {
  const token = randomToken(32);
  await db('identity_sessions').insert({
    identity_id: identityId,
    token_hash: sha256(token),
    ip: client.ip?.slice(0, 64),
    user_agent: client.userAgent?.slice(0, 512),
    expires_at: new Date(Date.now() + IDENTITY_SESSION_TTL),
  });
  return token;
}

export async function identityFromSession(token: string | undefined) {
  if (!token) return undefined;
  return db<IdentityRow>('identities')
    .join('identity_sessions', 'identity_sessions.identity_id', 'identities.id')
    .where('identity_sessions.token_hash', sha256(token))
    .where('identity_sessions.expires_at', '>', new Date())
    .first('identities.*');
}

export async function endIdentitySession(token: string | undefined) {
  if (token) await db('identity_sessions').where({ token_hash: sha256(token) }).delete();
}
