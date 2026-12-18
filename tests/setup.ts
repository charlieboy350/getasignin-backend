import { afterAll, beforeAll, beforeEach } from 'vitest';
import { db } from '../src/db/knex.js';
import { outbox } from '../src/lib/mailer.js';

beforeAll(async () => {
  await db.migrate.latest();
});

beforeEach(async () => {
  outbox.length = 0;
  await db.raw('TRUNCATE accounts, projects, identities RESTART IDENTITY CASCADE');
});

afterAll(async () => {
  await db.destroy();
});
