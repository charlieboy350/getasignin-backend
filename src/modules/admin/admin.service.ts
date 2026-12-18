import { db } from '../../db/knex.js';

const count = async (query: ReturnType<typeof db>) => Number((await query.count({ n: '*' }).first())?.n ?? 0);

export async function getStats() {
  const [accounts, verifiedAccounts, projects, liveApps, signupsLast30Days] = await Promise.all([
    count(db('accounts')),
    count(db('accounts').whereNotNull('email_verified_at')),
    count(db('projects')),
    count(db('project_apps').where({ environment: 'live', is_enabled: true })),
    count(db('accounts').where('created_at', '>', db.raw("now() - interval '30 days'"))),
  ]);
  return { accounts, verifiedAccounts, projects, liveApps, signupsLast30Days };
}

interface ListOptions {
  page: number;
  pageSize: number;
  search?: string;
}

export async function listAccounts({ page, pageSize, search }: ListOptions) {
  const base = db('accounts').modify((query) => {
    if (search) {
      query.where((q) =>
        q.whereILike('email', `%${search}%`).orWhereILike('first_name', `%${search}%`).orWhereILike('last_name', `%${search}%`),
      );
    }
  });

  const [total, rows] = await Promise.all([
    count(base.clone()),
    base
      .clone()
      .select(
        'accounts.*',
        db('project_members').count('*').whereRaw('project_members.account_id = accounts.id').as('project_count'),
      )
      .orderBy('created_at', 'desc')
      .limit(pageSize)
      .offset((page - 1) * pageSize),
  ]);

  return {
    total,
    page,
    pageSize,
    accounts: rows.map((row: Record<string, any>) => ({
      id: row.id,
      email: row.email,
      firstName: row.first_name,
      lastName: row.last_name,
      isSuperAdmin: row.is_super_admin,
      emailVerified: Boolean(row.email_verified_at),
      projectCount: Number(row.project_count),
      lastLoginAt: row.last_login_at,
      createdAt: row.created_at,
    })),
  };
}

export async function listProjects({ page, pageSize, search }: ListOptions) {
  const base = db('projects').modify((query) => {
    if (search) query.whereILike('projects.name', `%${search}%`);
  });

  const [total, rows] = await Promise.all([
    count(base.clone()),
    base
      .clone()
      .join('accounts', 'accounts.id', 'projects.created_by')
      .select(
        'projects.id',
        'projects.name',
        'projects.business_type',
        'projects.created_at',
        'accounts.email as owner_email',
        db('project_members').count('*').whereRaw('project_members.project_id = projects.id').as('member_count'),
        db('project_apps')
          .select('is_enabled')
          .whereRaw("project_apps.project_id = projects.id and project_apps.environment = 'live'")
          .as('live_enabled'),
      )
      .orderBy('projects.created_at', 'desc')
      .limit(pageSize)
      .offset((page - 1) * pageSize),
  ]);

  return {
    total,
    page,
    pageSize,
    projects: rows.map((row: Record<string, any>) => ({
      id: row.id,
      name: row.name,
      businessType: row.business_type,
      ownerEmail: row.owner_email,
      memberCount: Number(row.member_count),
      liveEnabled: Boolean(row.live_enabled),
      createdAt: row.created_at,
    })),
  };
}
