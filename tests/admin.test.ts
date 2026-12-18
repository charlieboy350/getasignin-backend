import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { api, auth, createProject, signupAndLogin } from './helpers.js';

describe('super admin', () => {
  it('is only reachable by super admins and shows customer counts', async () => {
    env.SUPER_ADMIN_EMAILS.push('boss@getasignin.com');
    const customer = await signupAndLogin('customer@example.com', 'Customer');
    await createProject(customer.token, 'Customer Shop');
    await api().get('/api/v1/admin/stats').set(auth(customer.token)).expect(403);

    const boss = await signupAndLogin('boss@getasignin.com', 'Boss');
    expect(boss.account.isSuperAdmin).toBe(true);

    const stats = await api().get('/api/v1/admin/stats').set(auth(boss.token)).expect(200);
    expect(stats.body).toMatchObject({ accounts: 2, verifiedAccounts: 2, projects: 1, liveApps: 0 });

    const accounts = await api().get('/api/v1/admin/accounts?search=customer').set(auth(boss.token)).expect(200);
    expect(accounts.body).toMatchObject({ total: 1, accounts: [{ email: 'customer@example.com', projectCount: 1 }] });

    const projects = await api().get('/api/v1/admin/projects').set(auth(boss.token)).expect(200);
    expect(projects.body.projects[0]).toMatchObject({ name: 'Customer Shop', ownerEmail: 'customer@example.com', memberCount: 1 });
  });
});
