import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';

export const PASSWORD_SALT_ROUNDS = 12;
export const SECRET_KEY_SALT_ROUNDS = 7;

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export const hashPassword = (password: string) => bcrypt.hash(password, PASSWORD_SALT_ROUNDS);
export const checkPassword = (password: string, hash: string) => bcrypt.compare(password, hash);

export type Environment = 'sandbox' | 'live';

const keyPrefix = (environment: Environment) => (environment === 'live' ? 'live' : 'test');

export function generateAppKeys(environment: Environment) {
  const prefix = keyPrefix(environment);
  return {
    publishableKey: `pk_${prefix}_${randomBytes(24).toString('hex')}`,
    secretKey: `sk_${prefix}_${randomBytes(48).toString('hex')}`,
  };
}

export const hashSecretKey = (secretKey: string) => bcrypt.hash(secretKey, SECRET_KEY_SALT_ROUNDS);
export const checkSecretKey = (secretKey: string, hash: string) => bcrypt.compare(secretKey, hash);
