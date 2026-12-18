import { Router } from 'express';
import { z } from 'zod';
import { parse, uuidParam } from '../../lib/validate.js';
import { environmentSchema } from '../apps/apps.schemas.js';
import * as endUsers from './endUsers.service.js';

// Mounted under /projects/:projectId/apps/:environment/users
export const endUserRoutes = Router({ mergeParams: true });

const env = (params: Record<string, string>) => parse(environmentSchema, params.environment);

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
});

endUserRoutes.get('/', async (req, res) => {
  res.json(await endUsers.listEndUsers(req.projectId!, env(req.params), parse(listQuery, req.query)));
});

endUserRoutes.get('/export', async (req, res) => {
  const csv = await endUsers.exportCsv(req.projectId!, env(req.params));
  res.attachment(`users-${env(req.params)}.csv`).type('text/csv').send(csv);
});

endUserRoutes.get('/stats', async (req, res) => {
  const { days } = parse(z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }), req.query);
  res.json(await endUsers.stats(req.projectId!, env(req.params), days));
});

endUserRoutes.delete('/:endUserId', async (req, res) => {
  await endUsers.deleteEndUser(req.projectId!, env(req.params), parse(uuidParam, req.params.endUserId));
  res.status(204).end();
});
