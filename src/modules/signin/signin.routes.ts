import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { env, isProduction } from '../../config/env.js';
import { locationFromHeaders } from '../../lib/geo.js';
import { emailSchema, parse, uuidParam } from '../../lib/validate.js';
import * as flows from './flows.service.js';
import {
  createIdentitySession,
  endIdentitySession,
  IDENTITY_COOKIE,
  IDENTITY_SESSION_TTL,
  type IdentityRow,
} from './identity.service.js';

const client = (req: Request): flows.Client => ({
  ip: req.ip,
  userAgent: req.get('user-agent'),
  location: locationFromHeaders(req),
  identityToken: req.cookies?.[IDENTITY_COOKIE],
});

async function rememberIdentity(req: Request, res: Response, identity: IdentityRow) {
  const token = await createIdentitySession(identity.id, client(req));
  res.cookie(IDENTITY_COOKIE, token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    maxAge: IDENTITY_SESSION_TTL,
    path: '/api/v1/public',
  });
}

const flowId = (req: Request) => parse(uuidParam, req.params.flowId);

const startSchema = z.object({
  publishableKey: z.string().regex(/^pk_(test|live)_[0-9a-f]+$/, 'Invalid publishable key'),
  referrer: z.string().max(2048).optional(),
  state: z.string().max(512).optional(),
});

const locationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative().optional(),
});

export const signinRoutes = Router();

signinRoutes.post('/flows', async (req, res) => {
  res.status(201).json(await flows.startFlow(parse(startSchema, req.body), client(req)));
});

signinRoutes.get('/flows/:flowId', async (req, res) => {
  res.json(await flows.getFlow(flowId(req)));
});

signinRoutes.post('/flows/:flowId/email', async (req, res) => {
  const { email, captchaToken } = parse(z.object({ email: emailSchema, captchaToken: z.string().max(4096).optional() }), req.body);
  res.json(await flows.sendEmailCode(flowId(req), email, captchaToken, client(req)));
});

signinRoutes.post('/flows/:flowId/verify', async (req, res) => {
  const { code } = parse(z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') }), req.body);
  const { identity, result } = await flows.verifyCode(flowId(req), code, client(req));
  await rememberIdentity(req, res, identity);
  res.json(result);
});

signinRoutes.post('/verify-link', async (req, res) => {
  const { token } = parse(z.object({ token: z.string().min(1, 'Token is required') }), req.body);
  const { identity, result } = await flows.verifyMagicLink(token, client(req));
  await rememberIdentity(req, res, identity);
  res.json(result);
});

signinRoutes.post('/flows/:flowId/allow', async (req, res) => {
  res.json(await flows.allow(flowId(req), client(req)));
});

signinRoutes.post('/flows/:flowId/location', async (req, res) => {
  res.json(await flows.saveLocation(flowId(req), parse(locationSchema, req.body)));
});

signinRoutes.post('/flows/:flowId/profile', async (req, res) => {
  res.json(await flows.submitProfile(flowId(req), req.body, client(req)));
});

// Browser goes here, then to Google, then back to the callback below, then to the hosted page.
signinRoutes.get('/flows/:flowId/google', async (req, res) => {
  res.redirect(await flows.googleStart(flowId(req)));
});

signinRoutes.get('/oauth/google/callback', async (req, res) => {
  const { state, code } = parse(z.object({ state: z.string().min(1), code: z.string().min(1) }), req.query);
  const { identity, flowId } = await flows.googleCallback(state, code, client(req));
  await rememberIdentity(req, res, identity);
  res.redirect(`${env.APP_URL}/signin/${flowId}`);
});

// "Not you?" on the hosted page.
signinRoutes.post('/forget-me', async (req, res) => {
  await endIdentitySession(req.cookies?.[IDENTITY_COOKIE]);
  res.clearCookie(IDENTITY_COOKIE, { path: '/api/v1/public' });
  res.status(204).end();
});

signinRoutes.post('/token', async (req, res) => {
  const [scheme, secretKey] = (req.get('authorization') ?? '').split(' ');
  if (scheme !== 'Bearer' || !/^sk_(test|live)_/.test(secretKey ?? '')) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Send your secret key as a Bearer token' } });
    return;
  }
  const { code } = parse(z.object({ code: z.string().min(1, 'Code is required') }), req.body);
  res.json(await flows.exchangeCode(code, secretKey));
});
