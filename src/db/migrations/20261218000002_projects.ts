import type { Knex } from 'knex';

export async function up(knex: Knex) {
  await knex.schema.createTable('projects', (table) => {
    table.uuid('id').primary().defaultTo(knex.fn.uuid());
    table.string('name', 120).notNullable();
    table.string('business_type', 40).notNullable();
    table.uuid('created_by').notNullable().references('accounts.id');
    table.jsonb('branding').notNullable();
    table.jsonb('signin_settings').notNullable();
    table.jsonb('profile_form').notNullable();
    table.timestamps(true, true);
  });

  await knex.schema.createTable('project_members', (table) => {
    table.uuid('project_id').notNullable().references('projects.id').onDelete('CASCADE');
    table.uuid('account_id').notNullable().references('accounts.id').onDelete('CASCADE');
    table.enu('role', ['owner', 'member'], { useNative: true, enumName: 'project_role' }).notNullable();
    table.timestamp('joined_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.primary(['project_id', 'account_id']);
  });

  await knex.schema.createTable('project_invites', (table) => {
    table.uuid('id').primary().defaultTo(knex.fn.uuid());
    table.uuid('project_id').notNullable().references('projects.id').onDelete('CASCADE');
    table.string('email', 254).notNullable();
    table.uuid('invited_by').notNullable().references('accounts.id');
    table.string('token_hash', 64).notNullable().unique();
    table.timestamp('expires_at', { useTz: true }).notNullable();
    table.timestamp('accepted_at', { useTz: true });
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  // Every project has exactly one sandbox app and one live app, each with its own keys.
  await knex.schema.createTable('project_apps', (table) => {
    table.uuid('id').primary().defaultTo(knex.fn.uuid());
    table.uuid('project_id').notNullable().references('projects.id').onDelete('CASCADE');
    table.enu('environment', ['sandbox', 'live'], { useNative: true, enumName: 'app_environment' }).notNullable();
    table.string('publishable_key', 80).notNullable().unique();
    table.string('secret_key_hash').notNullable();
    table.string('secret_key_last4', 4).notNullable();
    table.string('allowed_domain', 253);
    table.string('domain_verification_token', 64).notNullable();
    table.timestamp('domain_verified_at', { useTz: true });
    table.string('redirect_url', 2048);
    table.integer('registration_limit');
    table.boolean('is_enabled').notNullable().defaultTo(false);
    table.timestamps(true, true);
    table.unique(['project_id', 'environment']);
  });
}

export async function down(knex: Knex) {
  await knex.schema.dropTable('project_apps');
  await knex.schema.dropTable('project_invites');
  await knex.schema.dropTable('project_members');
  await knex.schema.dropTable('projects');
  await knex.raw('DROP TYPE IF EXISTS app_environment');
  await knex.raw('DROP TYPE IF EXISTS project_role');
}
