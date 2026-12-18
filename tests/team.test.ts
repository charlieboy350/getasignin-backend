import { describe, expect, it } from 'vitest';
import { api, auth, createProject, signupAndLogin, tokenFromLastMail } from './helpers.js';

describe('team invites', () => {
  it('invites a teammate who joins the same project as a member', async () => {
    const owner = await signupAndLogin('name@nerdstack.co', 'Naeem');
    const { project } = await createProject(owner.token);
    const base = `/api/v1/projects/${project.id}`;

    await api().post(`${base}/invites`).set(auth(owner.token)).send({ email: 'Bilal@nerdstack.co' }).expect(201);
    await api().post(`${base}/invites`).set(auth(owner.token)).send({ email: 'bilal@nerdstack.co' }).expect(409);
    const inviteToken = tokenFromLastMail('bilal@nerdstack.co');

    const wrongPerson = await signupAndLogin('someone@nerdstack.co', 'Someone');
    await api().post('/api/v1/invites/accept').set(auth(wrongPerson.token)).send({ token: inviteToken }).expect(403);

    const bilal = await signupAndLogin('bilal@nerdstack.co', 'Bilal');
    await api().post('/api/v1/invites/accept').set(auth(bilal.token)).send({ token: inviteToken }).expect(200);

    const members = await api().get(`${base}/members`).set(auth(bilal.token)).expect(200);
    expect(members.body.members.map((m: { email: string; role: string }) => [m.email, m.role])).toEqual([
      ['name@nerdstack.co', 'owner'],
      ['bilal@nerdstack.co', 'member'],
    ]);

    await api().post(`${base}/invites`).set(auth(bilal.token)).send({ email: 'x@nerdstack.co' }).expect(403);
    await api().delete(base).set(auth(bilal.token)).expect(403);
    await api().delete(`${base}/members/${owner.account.id}`).set(auth(owner.token)).expect(400);

    await api().delete(`${base}/members/${bilal.account.id}`).set(auth(bilal.token)).expect(204);
    await api().get(base).set(auth(bilal.token)).expect(404);
  });

  it('lets the owner cancel an invite', async () => {
    const owner = await signupAndLogin();
    const { project } = await createProject(owner.token);
    const base = `/api/v1/projects/${project.id}`;

    const { body } = await api().post(`${base}/invites`).set(auth(owner.token)).send({ email: 'x@example.com' }).expect(201);
    await api().delete(`${base}/invites/${body.invite.id}`).set(auth(owner.token)).expect(204);
    const invites = await api().get(`${base}/invites`).set(auth(owner.token)).expect(200);
    expect(invites.body.invites).toEqual([]);
  });
});
