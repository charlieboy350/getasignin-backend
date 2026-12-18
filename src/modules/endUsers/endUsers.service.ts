import { db } from '../../db/knex.js';
import { notFound } from '../../lib/errors.js';
import type { Environment } from '../../lib/crypto.js';

async function appId(projectId: string, environment: Environment) {
  const app = await db('project_apps').where({ project_id: projectId, environment }).first('id');
  if (!app) throw notFound('App not found');
  return app.id as string;
}

const toEndUser = (row: Record<string, any>) => ({
  id: row.id,
  email: row.email,
  firstName: row.first_name,
  lastName: row.last_name,
  fullName: row.full_name,
  gender: row.gender,
  dateOfBirth: row.date_of_birth,
  mobileNumber: row.mobile_number,
  avatarUrl: row.avatar_url,
  firstProvider: row.first_provider,
  lastProvider: row.last_provider,
  signinCount: row.signin_count,
  lastIp: row.last_ip,
  lastLocation: row.last_location,
  firstSignupAt: row.first_signup_at,
  lastSigninAt: row.last_signin_at,
});

const filtered = (id: string, search?: string) =>
  db('end_users')
    .where({ app_id: id })
    .modify((q) => {
      if (search) {
        q.where((w) => w.whereILike('email', `%${search}%`).orWhereILike('first_name', `%${search}%`).orWhereILike('last_name', `%${search}%`).orWhereILike('full_name', `%${search}%`));
      }
    });

export async function listEndUsers(projectId: string, environment: Environment, opts: { page: number; pageSize: number; search?: string }) {
  const id = await appId(projectId, environment);
  const [countRow, rows] = await Promise.all([
    filtered(id, opts.search).count({ n: '*' }).first(),
    filtered(id, opts.search)
      .orderBy('first_signup_at', 'desc')
      .limit(opts.pageSize)
      .offset((opts.page - 1) * opts.pageSize),
  ]);
  return { total: Number(countRow?.n ?? 0), page: opts.page, pageSize: opts.pageSize, users: rows.map(toEndUser) };
}

const CSV_COLUMNS = [
  'id', 'email', 'firstName', 'lastName', 'fullName', 'gender', 'dateOfBirth', 'mobileNumber',
  'firstProvider', 'lastProvider', 'signinCount', 'lastIp', 'firstSignupAt', 'lastSigninAt',
] as const;

const csvCell = (value: unknown) => {
  if (value === null || value === undefined) return '';
  const text = value instanceof Date ? value.toISOString() : String(value);
  // Leading = + - @ would run as a formula in Excel, so they are quoted with an apostrophe.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export async function exportCsv(projectId: string, environment: Environment) {
  const id = await appId(projectId, environment);
  const rows = (await filtered(id).orderBy('first_signup_at')).map(toEndUser);
  const lines = rows.map((user: ReturnType<typeof toEndUser>) => CSV_COLUMNS.map((column) => csvCell(user[column])).join(','));
  return [CSV_COLUMNS.join(','), ...lines].join('\n');
}

export async function deleteEndUser(projectId: string, environment: Environment, endUserId: string) {
  const id = await appId(projectId, environment);
  const deleted = await db('end_users').where({ id: endUserId, app_id: id }).delete();
  if (!deleted) throw notFound('User not found');
}

export async function stats(projectId: string, environment: Environment, days: number) {
  const id = await appId(projectId, environment);
  const since = db.raw(`now() - (? * interval '1 day')`, [days]);

  const [totals, daily, providers] = await Promise.all([
    db('end_users').where({ app_id: id }).count({ users: '*' }).first(),
    db('signin_events')
      .where({ app_id: id })
      .where('created_at', '>', since)
      .select(db.raw(`to_char(date_trunc('day', created_at), 'YYYY-MM-DD') as day`))
      .count({ signins: '*' })
      .select(db.raw('count(*) filter (where is_signup) as signups'))
      .groupBy('day')
      .orderBy('day'),
    db('signin_events').where({ app_id: id }).where('created_at', '>', since).select('provider').count({ n: '*' }).groupBy('provider'),
  ]);

  return {
    totalUsers: Number(totals?.users ?? 0),
    daily: daily.map((d: Record<string, any>) => ({ day: d.day, signins: Number(d.signins), signups: Number(d.signups) })),
    byProvider: Object.fromEntries(providers.map((p: Record<string, any>) => [p.provider, Number(p.n)])),
  };
}
