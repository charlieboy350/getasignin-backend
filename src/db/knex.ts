import knexFactory, { type Knex } from 'knex';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env, isTest } from '../config/env.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export const knexConfig: Knex.Config = {
  client: 'pg',
  connection: isTest && env.TEST_DATABASE_URL ? env.TEST_DATABASE_URL : env.DATABASE_URL,
  pool: { min: 0, max: 10 },
  migrations: {
    directory: path.join(here, 'migrations'),
    tableName: 'knex_migrations',
    loadExtensions: [path.extname(fileURLToPath(import.meta.url))],
  },
};

export const db = knexFactory(knexConfig);
