import type { Knex } from 'knex';
import type { z } from 'zod';
import { db } from '../../db/knex.js';
import { notFound } from '../../lib/errors.js';
import { createAppsForProject, listApps } from '../apps/apps.service.js';
import { scoreForm } from './friction.js';
import {
  defaultBranding,
  defaultProfileForm,
  defaultSigninSettings,
  type Branding,
  type createProjectSchema,
  type ProfileForm,
  type SigninSettings,
  type updateProjectSchema,
} from './projects.schemas.js';

export type ProjectRole = 'owner' | 'member';

interface ProjectRow {
  id: string;
  name: string;
  business_type: string;
  created_by: string;
  branding: Branding;
  signin_settings: SigninSettings;
  profile_form: ProfileForm;
  created_at: Date;
  updated_at: Date;
}

const toProject = (row: ProjectRow, role?: ProjectRole) => ({
  id: row.id,
  name: row.name,
  businessType: row.business_type,
  branding: row.branding,
  signinSettings: row.signin_settings,
  profileForm: row.profile_form,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  formScore: scoreForm(row.signin_settings, row.profile_form),
  ...(role && { role }),
});

export async function findMembership(projectId: string, accountId: string, trx: Knex = db) {
const row = await trx('project_members').where({ project_id: projectId, account_id: accountId }).first('role');
  return row as { role: ProjectRole } | undefined;
}

async function getProjectRow(projectId: string) {
  const row = await db<ProjectRow>('projects').where({ id: projectId }).first();
  if (!row) throw notFound('Project not found');
  return row;
}

export async function listProjects(accountId: string) {
  const rows = await db('projects')
    .join('project_members', 'project_members.project_id', 'projects.id')
    .where('project_members.account_id', accountId)
    .orderBy('projects.created_at', 'desc')
    .select('projects.*', 'project_members.role');
  return rows.map((row) => toProject(row, row.role));
}

export async function createProject(accountId: string, input: z.infer<typeof createProjectSchema>) {
  return db.transaction(async (trx) => {
    const [project] = await trx<ProjectRow>('projects')
      .insert({
        name: input.name,
        business_type: input.businessType,
        created_by: accountId,
        branding: defaultBranding(input.name),
        signin_settings: defaultSigninSettings,
        profile_form: defaultProfileForm,
      })
      .returning('*');

    await trx('project_members').insert({ project_id: project.id, account_id: accountId, role: 'owner' });
    const apps = await createAppsForProject(trx, project.id);

    return { project: toProject(project, 'owner'), apps };
  });
}

export async function getProject(projectId: string, role: ProjectRole) {
  const project = await getProjectRow(projectId);
  return { project: toProject(project, role), apps: await listApps(projectId) };
}

export async function updateProject(projectId: string, input: z.infer<typeof updateProjectSchema>) {
  const [row] = await db<ProjectRow>('projects')
    .where({ id: projectId })
    .update({
      ...(input.name !== undefined && { name: input.name }),
      ...(input.businessType !== undefined && { business_type: input.businessType }),
      updated_at: new Date(),
    })
    .returning('*');
  if (!row) throw notFound('Project not found');
  return toProject(row);
}

type SettingsColumn = 'branding' | 'signin_settings' | 'profile_form';

export async function updateSettings<T>(projectId: string, column: SettingsColumn, value: T) {
  const [row] = await db<ProjectRow>('projects')
    .where({ id: projectId })
    .update({ [column]: value, updated_at: new Date() })
    .returning('*');
  if (!row) throw notFound('Project not found');
  return toProject(row);
}

export async function deleteProject(projectId: string) {
  await db('projects').where({ id: projectId }).delete();
}
