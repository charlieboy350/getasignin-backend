import { Router } from 'express';
import { z } from 'zod';
import { parse } from '../../lib/validate.js';
import * as admin from './admin.service.js';

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
});

export const adminRoutes = Router();

adminRoutes.get('/stats', async (_req, res) => {
  res.json(await admin.getStats());
});

adminRoutes.get('/accounts', async (req, res) => {
  res.json(await admin.listAccounts(parse(listQuery, req.query)));
});

adminRoutes.get('/projects', async (req, res) => {
  res.json(await admin.listProjects(parse(listQuery, req.query)));
});
