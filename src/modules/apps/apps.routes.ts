import { Router } from 'express';
import { parse } from '../../lib/validate.js';
import { environmentSchema, updateAppSchema } from './apps.schemas.js';
import * as apps from './apps.service.js';
import { endUserRoutes } from '../endUsers/endUsers.routes.js';

export const appRoutes = Router({ mergeParams: true });

const environment = (params: Record<string, string>) => parse(environmentSchema, params.environment);

appRoutes.get('/', async (req, res) => {
  res.json({ apps: await apps.listApps(req.projectId!) });
});

appRoutes.patch('/:environment', async (req, res) => {
  const input = parse(updateAppSchema, req.body);
  res.json({ app: await apps.updateApp(req.projectId!, environment(req.params), input) });
});

appRoutes.post('/:environment/rotate-secret', async (req, res) => {
  res.json({ app: await apps.rotateSecret(req.projectId!, environment(req.params)) });
});

appRoutes.post('/:environment/verify-domain', async (req, res) => {
  res.json({ app: await apps.verifyDomain(req.projectId!, environment(req.params)) });
});

appRoutes.use('/:environment/users', endUserRoutes);
