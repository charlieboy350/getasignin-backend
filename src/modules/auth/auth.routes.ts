import { Router, type Request } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { parse } from '../../lib/validate.js';
import * as schemas from './auth.schemas.js';
import * as auth from './auth.service.js';

const clientInfo = (req: Request) => ({ ip: req.ip, userAgent: req.get('user-agent') });

export const authRoutes = Router();

authRoutes.post('/signup', async (req, res) => {
  const account = await auth.signup(parse(schemas.signupSchema, req.body));
  res.status(201).json({ account, message: 'We emailed you a code and a sign-in link' });
});

authRoutes.post('/login', async (req, res) => {
  const { email } = parse(schemas.emailOnlySchema, req.body);
  await auth.requestSigninCode(email);
  res.json({ message: 'If you have an account, we emailed you a code and a sign-in link' });
});

authRoutes.post('/verify-code', async (req, res) => {
  const { email, code } = parse(schemas.verifyCodeSchema, req.body);
  res.json(await auth.verifyCode(email, code, clientInfo(req)));
});

authRoutes.post('/verify-link', async (req, res) => {
  const { token } = parse(schemas.tokenSchema, req.body);
  res.json(await auth.verifyLink(token, clientInfo(req)));
});

authRoutes.post('/refresh', async (req, res) => {
  const { refreshToken } = parse(schemas.refreshSchema, req.body);
  res.json(await auth.refresh(refreshToken, clientInfo(req)));
});

authRoutes.post('/logout', async (req, res) => {
  const { refreshToken } = parse(schemas.refreshSchema, req.body);
  await auth.logout(refreshToken);
  res.status(204).end();
});

authRoutes.get('/me', requireAuth, async (req, res) => {
  res.json({ account: await auth.getMe(req.account!.sub) });
});

authRoutes.patch('/me', requireAuth, async (req, res) => {
  const input = parse(schemas.updateProfileSchema, req.body);
  res.json({ account: await auth.updateProfile(req.account!.sub, input) });
});
