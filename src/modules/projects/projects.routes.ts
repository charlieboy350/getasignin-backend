import { Router } from 'express';
import { z } from 'zod';
import { parse } from '../../lib/validate.js';
import { requireProjectRole } from '../../middleware/projectAccess.js';
import { appRoutes } from '../apps/apps.routes.js';
import { teamRoutes } from '../team/team.routes.js';
import * as schemas from './projects.schemas.js';
import * as projects from './projects.service.js';
import { scoreForm } from './friction.js';

export const projectRoutes = Router();

projectRoutes.get('/', async (req, res) => {
  res.json({ projects: await projects.listProjects(req.account!.sub) });
});

projectRoutes.post('/', async (req, res) => {
  const input = parse(schemas.createProjectSchema, req.body);
  res.status(201).json(await projects.createProject(req.account!.sub, input));
});

projectRoutes.get('/business-types', (_req, res) => {
  res.json({ businessTypes: schemas.BUSINESS_TYPES });
});

const project = Router({ mergeParams: true });
projectRoutes.use('/:projectId', requireProjectRole(), project);

project.get('/', async (req, res) => {
  res.json(await projects.getProject(req.projectId!, req.projectRole!));
});

project.patch('/', async (req, res) => {
  const input = parse(schemas.updateProjectSchema, req.body);
  res.json({ project: await projects.updateProject(req.projectId!, input) });
});

project.delete('/', requireProjectRole('owner'), async (req, res) => {
  await projects.deleteProject(req.projectId!);
  res.status(204).end();
});

project.put('/settings/branding', async (req, res) => {
  const branding = parse(schemas.brandingSchema, req.body);
  res.json({ project: await projects.updateSettings(req.projectId!, 'branding', branding) });
});

project.put('/settings/signin', async (req, res) => {
  const settings = parse(schemas.signinSettingsSchema, req.body);
  res.json({ project: await projects.updateSettings(req.projectId!, 'signin_settings', settings) });
});

project.put('/settings/profile-form', async (req, res) => {
  const form = parse(schemas.profileFormSchema, req.body);
  res.json({ project: await projects.updateSettings(req.projectId!, 'profile_form', form) });
});

// Preview the irritation and security scores for settings that are not saved yet.
project.post('/settings/score', (req, res) => {
  const { signinSettings, profileForm } = parse(
    z.object({ signinSettings: schemas.signinSettingsSchema, profileForm: schemas.profileFormSchema }),
    req.body,
  );
  res.json(scoreForm(signinSettings, profileForm));
});

project.use('/apps', appRoutes);
project.use('/', teamRoutes);
