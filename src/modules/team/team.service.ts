import { env } from '../../config/env.js';
import { db } from '../../db/knex.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { sendMail } from '../../lib/mailer.js';
import { findAccountById } from '../auth/auth.service.js';
import { findMembership } from '../projects/projects.service.js';

const INVITE_TTL = 7 * 24 * 60 * 60 * 1000;

export async function listMembers(projectId: string) {
  const rows = await db('project_members')
    .join('accounts', 'accounts.id', 'project_members.account_id')
    .where('project_members.project_id', projectId)
    .orderBy('project_members.joined_at')
    .select('accounts.id', 'accounts.email', 'accounts.first_name', 'accounts.last_name', 'project_members.role', 'project_members.joined_at');

  return rows.map((row) => ({
    accountId: row.id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    role: row.role,
    joinedAt: row.joined_at,
  }));
}

export async function removeMember(projectId: string, accountId: string, actor: { id: string; role: string }) {
  const leavingThemselves = actor.id === accountId;
  if (!leavingThemselves && actor.role !== 'owner') throw forbidden('Only the project owner can remove members');

  const membership = await findMembership(projectId, accountId);
  if (!membership) throw notFound('Member not found');
  if (membership.role === 'owner') throw badRequest('OWNER_CANNOT_LEAVE', 'The project owner cannot be removed');

  await db('project_members').where({ project_id: projectId, account_id: accountId }).delete();
}

const pendingInvites = (projectId: string) =>
  db('project_invites')
    .where({ project_id: projectId })
    .whereNull('accepted_at')
    .where('expires_at', '>', new Date());

export async function listInvites(projectId: string) {
  const rows = await pendingInvites(projectId).orderBy('created_at', 'desc');
  return rows.map((row) => ({ id: row.id, email: row.email, expiresAt: row.expires_at, createdAt: row.created_at }));
}

export async function createInvite(projectId: string, email: string, invitedBy: string) {
  const existingMember = await db('project_members')
    .join('accounts', 'accounts.id', 'project_members.account_id')
    .where({ 'project_members.project_id': projectId, 'accounts.email': email })
    .first();
  if (existingMember) throw conflict('ALREADY_MEMBER', 'This person is already in the project');

  if (await pendingInvites(projectId).where({ email }).first()) {
    throw conflict('ALREADY_INVITED', 'This person already has a pending invite');
  }

  const token = randomToken();
  const [invite] = await db('project_invites')
    .insert({
      project_id: projectId,
      email,
      invited_by: invitedBy,
      token_hash: sha256(token),
      expires_at: new Date(Date.now() + INVITE_TTL),
    })
    .returning('*');

  const [project, inviter] = await Promise.all([
    db('projects').where({ id: projectId }).first('name'),
    findAccountById(invitedBy),
  ]);

  await sendMail({
    to: email,
    subject: `${inviter?.first_name ?? 'Someone'} invited you to ${project.name} on Get a Signin`,
    text: `${inviter?.first_name} ${inviter?.last_name} invited you to join the project "${project.name}".\n\nAccept the invite here:\n${env.APP_URL}/invites/accept?token=${token}\n\nThe invite expires in 7 days.`,
  });

  return { id: invite.id, email: invite.email, expiresAt: invite.expires_at, createdAt: invite.created_at };
}

export async function cancelInvite(projectId: string, inviteId: string) {
  const deleted = await db('project_invites').where({ id: inviteId, project_id: projectId }).whereNull('accepted_at').delete();
  if (!deleted) throw notFound('Invite not found');
}

export async function acceptInvite(token: string, accountId: string, accountEmail: string) {
  const invite = await db('project_invites')
    .where({ token_hash: sha256(token) })
    .whereNull('accepted_at')
    .where('expires_at', '>', new Date())
    .first();
  if (!invite) throw badRequest('INVALID_TOKEN', 'This invite is invalid or has expired');
  if (invite.email !== accountEmail) {
    throw forbidden(`This invite was sent to ${invite.email}. Sign in with that email to accept it.`);
  }

  await db.transaction(async (trx) => {
    await trx('project_invites').where({ id: invite.id }).update({ accepted_at: new Date() });
    await trx('project_members')
      .insert({ project_id: invite.project_id, account_id: accountId, role: 'member' })
      .onConflict(['project_id', 'account_id'])
      .ignore();
  });

  return { projectId: invite.project_id as string };
}
