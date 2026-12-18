import type { Request } from 'express';
import { isIP } from 'node:net';
import { env, isTest } from '../config/env.js';

export interface IpLocation {
  country: string | null;
  region: string | null;
  city: string | null;
  latitude?: number | null;
  longitude?: number | null;
  timezone?: string | null;
}

// Free location from CloudFront or Cloudflare headers, when the API happens to sit behind them.
export function locationFromHeaders(req: Request): IpLocation | null {
  const header = (name: string) => req.get(name) || null;
  const country = header('cloudfront-viewer-country') ?? header('cf-ipcountry');
  if (!country) return null;
  return {
    country,
    region: header('cloudfront-viewer-country-region-name') ?? header('cf-region'),
    city: header('cloudfront-viewer-city') ?? header('cf-ipcity'),
  };
}

const isPrivateIp = (ip: string) =>
  /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|fc|fd|fe80:)/i.test(ip.replace(/^::ffff:/, ''));

export const geo = {
  // Looks the IP up with ipinfo.io. Never throws: location is nice to have, not required.
  async lookup(ip: string | undefined): Promise<IpLocation | null> {
    if (!ip || isTest) return null;
    const address = ip.replace(/^::ffff:/, '');
    if (!isIP(address) || isPrivateIp(address)) return null;

    try {
      const token = env.IPINFO_TOKEN ? `?token=${env.IPINFO_TOKEN}` : '';
      const res = await fetch(`https://ipinfo.io/${address}/json${token}`, { signal: AbortSignal.timeout(1500) });
      if (!res.ok) return null;
      const data = (await res.json()) as Record<string, string>;
      const [latitude, longitude] = (data.loc ?? '').split(',').map(Number);
      return {
        country: data.country ?? null,
        region: data.region ?? null,
        city: data.city ?? null,
        latitude: Number.isFinite(latitude) ? latitude : null,
        longitude: Number.isFinite(longitude) ? longitude : null,
        timezone: data.timezone ?? null,
      };
    } catch {
      return null;
    }
  },
};
