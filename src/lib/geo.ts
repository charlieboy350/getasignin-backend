import type { Request } from 'express';

export interface IpLocation {
  country: string | null;
  region: string | null;
  city: string | null;
}

// Reads the location headers CloudFront or Cloudflare add when the API sits behind them.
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
