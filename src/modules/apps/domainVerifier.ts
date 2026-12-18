import { resolveTxt } from 'node:dns/promises';

export const VERIFICATION_PREFIX = 'getasignin-verification=';

// Looks for a TXT record "getasignin-verification=<token>" on the domain.
export async function hasVerificationRecord(domain: string, token: string) {
  try {
    const records = await resolveTxt(domain);
    return records.some((parts) => parts.join('') === `${VERIFICATION_PREFIX}${token}`);
  } catch {
    return false;
  }
}
