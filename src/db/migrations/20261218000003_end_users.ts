import type { Knex } from 'knex';

export async function up(knex: Knex) {
  // A person whose email Get a Signin has verified. Shared across every project.
  await knex.schema.createTable('identities', (table) => {
    table.uuid('id').primary().defaultTo(knex.fn.uuid());
    table.string('email', 254).notNullable().unique();
    table.string('google_sub', 255).unique();
    table.timestamp('email_verified_at', { useTz: true }).notNullable();
    table.timestamps(true, true);
  });

  // Remembers a verified person in their browser, so other projects only ask them to "Allow".
  await knex.schema.createTable('identity_sessions', (table) => {
    table.uuid('id').primary().defaultTo(knex.fn.uuid());
    table.uuid('identity_id').notNullable().references('identities.id').onDelete('CASCADE');
    table.string('token_hash', 64).notNullable().unique();
    table.string('ip', 64);
    table.string('user_agent', 512);
    table.timestamp('expires_at', { useTz: true }).notNullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  // A project's own user. The same email on two projects (or sandbox and live) is two end users.
  await knex.schema.createTable('end_users', (table) => {
    table.uuid('id').primary().defaultTo(knex.fn.uuid());
    table.uuid('app_id').notNullable().references('project_apps.id').onDelete('CASCADE');
    table.uuid('identity_id').notNullable().references('identities.id').onDelete('CASCADE');
    table.string('email', 254).notNullable();
    table.string('first_name', 100);
    table.string('last_name', 100);
    table.string('full_name', 200);
    table.string('gender', 30);
    table.string('date_of_birth', 10);
    table.string('mobile_number', 20);
    table.string('avatar_url', 2048);
    table.string('first_provider', 20).notNullable();
    table.string('last_provider', 20).notNullable();
    table.integer('signin_count').notNullable().defaultTo(0);
    table.string('last_ip', 64);
    table.jsonb('last_location');
    table.timestamp('first_signup_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('last_signin_at', { useTz: true });
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.unique(['app_id', 'identity_id']);
    table.index(['app_id', 'first_signup_at']);
  });

  await knex.schema.createTable('signin_flows', (table) => {
    table.uuid('id').primary().defaultTo(knex.fn.uuid());
    table.uuid('app_id').notNullable().references('project_apps.id').onDelete('CASCADE');
    table.string('status', 20).notNullable();
    table.string('referrer', 2048);
    table.string('client_state', 512);
    table.string('ip', 64);
    table.string('user_agent', 512);
    table.string('email', 254);
    table.uuid('identity_id').references('identities.id').onDelete('SET NULL');
    table.uuid('end_user_id').references('end_users.id').onDelete('SET NULL');
    table.string('provider', 20);
    table.string('code_hash', 64);
    table.string('magic_token_hash', 64).unique();
    table.integer('code_attempts').notNullable().defaultTo(0);
    table.integer('codes_sent').notNullable().defaultTo(0);
    table.timestamp('code_expires_at', { useTz: true });
    table.string('oauth_state', 64);
    table.jsonb('geolocation');
    table.timestamp('expires_at', { useTz: true }).notNullable();
    table.timestamp('completed_at', { useTz: true });
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  // One row per successful sign-in, for the dashboard's stats.
  await knex.schema.createTable('signin_events', (table) => {
    table.uuid('id').primary().defaultTo(knex.fn.uuid());
    table.uuid('app_id').notNullable().references('project_apps.id').onDelete('CASCADE');
    table.uuid('end_user_id').notNullable().references('end_users.id').onDelete('CASCADE');
    table.boolean('is_signup').notNullable();
    table.string('provider', 20).notNullable();
    table.string('ip', 64);
    table.string('user_agent', 512);
    table.string('referrer', 2048);
    table.jsonb('location');
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.index(['app_id', 'created_at']);
  });

  // Short-lived code posted to the customer's redirect URL and exchanged with the secret key.
  await knex.schema.createTable('auth_codes', (table) => {
    table.uuid('id').primary().defaultTo(knex.fn.uuid());
    table.uuid('app_id').notNullable().references('project_apps.id').onDelete('CASCADE');
    table.string('code_hash', 64).notNullable().unique();
    table.jsonb('payload').notNullable();
    table.timestamp('expires_at', { useTz: true }).notNullable();
    table.timestamp('used_at', { useTz: true });
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
}

export async function down(knex: Knex) {
  for (const table of ['auth_codes', 'signin_events', 'signin_flows', 'end_users', 'identity_sessions', 'identities']) {
    await knex.schema.dropTable(table);
  }
}
