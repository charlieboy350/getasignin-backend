import { Router, type Request } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { parse } from '../../lib/validate.js';
import * as schemas from './auth.schemas.js';
import * as auth from './auth.service.js';

const clientInfo = (req: Request) => ({ ip: req.ip, userAgent: req.get('user-agent') });

export const authRoutes = Router();

authRoutes.post('/signup', async (req, res) => {
  const account = await auth.signup(parse(schemas.signupSchema, req.body));
  res.status(201).json({ account, message: 'Check your inbox to verify your email' });
});

authRoutes.post('/verify-email', async (req, res) => {
  const { token } = parse(schemas.tokenSchema, req.body);
  await auth.verifyEmail(token);
  res.json({ message: 'Email verified, you can sign in now' });
});

authRoutes.post('/resend-verification', async (req, res) => {
  const { email } = parse(schemas.emailOnlySchema, req.body);
  await auth.resendVerification(email);
  res.json({ message: 'If that account needs verifying, we sent a new link' });
});

authRoutes.post('/login', async (req, res) => {
  const { email, password } = parse(schemas.loginSchema, req.body);
  res.json(await auth.login(email, password, clientInfo(req)));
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

authRoutes.post('/forgot-password', async (req, res) => {
  const { email } = parse(schemas.emailOnlySchema, req.body);
  await auth.forgotPassword(email);
  res.json({ message: 'If an account exists for that email, we sent a reset link' });
});

authRoutes.post('/reset-password', async (req, res) => {
  const { token, password } = parse(schemas.resetPasswordSchema, req.body);
  await auth.resetPassword(token, password);
  res.json({ message: 'Password updated, please sign in again' });
});

authRoutes.get('/me', requireAuth, async (req, res) => {
  res.json({ account: await auth.getMe(req.account!.sub) });
});

authRoutes.patch('/me', requireAuth, async (req, res) => {
  const input = parse(schemas.updateProfileSchema, req.body);
  res.json({ account: await auth.updateProfile(req.account!.sub, input) });
});

authRoutes.post('/me/password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = parse(schemas.changePasswordSchema, req.body);
  await auth.changePassword(req.account!.sub, currentPassword, newPassword);
  res.json({ message: 'Password changed' });
});
