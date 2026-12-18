import { Router } from 'express';
import { z } from 'zod';
import { emailSchema, parse, uuidParam } from '../../lib/validate.js';
import { requireProjectRole } from '../../middleware/projectAccess.js';
import * as team from './team.service.js';

// Mounted under /projects/:projectId
export const teamRoutes = Router({ mergeParams: true });

teamRoutes.get('/members', async (req, res) => {
  res.json({ members: await team.listMembers(req.projectId!) });
});

teamRoutes.delete('/members/:accountId', async (req, res) => {
  const accountId = parse(uuidParam, req.params.accountId);
  await team.removeMember(req.projectId!, accountId, { id: req.account!.sub, role: req.projectRole! });
  res.status(204).end();
});

teamRoutes.get('/invites', async (req, res) => {
  res.json({ invites: await team.listInvites(req.projectId!) });
});

teamRoutes.post('/invites', requireProjectRole('owner'), async (req, res) => {
  const { email } = parse(z.object({ email: emailSchema }), req.body);
  res.status(201).json({ invite: await team.createInvite(req.projectId!, email, req.account!.sub) });
});

teamRoutes.delete('/invites/:inviteId', requireProjectRole('owner'), async (req, res) => {
  await team.cancelInvite(req.projectId!, parse(uuidParam, req.params.inviteId));
  res.status(204).end();
});

// Mounted under /invites
export const inviteRoutes = Router();

inviteRoutes.post('/accept', async (req, res) => {
  const { token } = parse(z.object({ token: z.string().min(1, 'Token is required') }), req.body);
  res.json(await team.acceptInvite(token, req.account!.sub, req.account!.email));
});
