import type { Knex } from 'knex';

export async function up(knex: Knex) {
  await knex.schema.createTable('accounts', (table) => {
    table.uuid('id').primary().defaultTo(knex.fn.uuid());
    table.string('email', 254).notNullable().unique();
    table.string('password_hash').notNullable();
    table.string('first_name', 100).notNullable();
    table.string('last_name', 100).notNullable();
    table.boolean('is_super_admin').notNullable().defaultTo(false);
    table.timestamp('email_verified_at', { useTz: true });
    table.timestamp('last_login_at', { useTz: true });
    table.timestamps(true, true);
  });

  // One-time tokens for email verification and password resets. Only the hash is stored.
  await knex.schema.createTable('account_tokens', (table) => {
    table.uuid('id').primary().defaultTo(knex.fn.uuid());
    table.uuid('account_id').notNullable().references('accounts.id').onDelete('CASCADE');
    table.enu('type', ['verify_email', 'reset_password'], { useNative: true, enumName: 'account_token_type' }).notNullable();
    table.string('token_hash', 64).notNullable().unique();
    table.timestamp('expires_at', { useTz: true }).notNullable();
    table.timestamp('used_at', { useTz: true });
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('sessions', (table) => {
    table.uuid('id').primary().defaultTo(knex.fn.uuid());
    table.uuid('account_id').notNullable().references('accounts.id').onDelete('CASCADE');
    table.string('refresh_token_hash', 64).notNullable().unique();
    table.string('ip', 64);
    table.string('user_agent', 512);
    table.timestamp('expires_at', { useTz: true }).notNullable();
    table.timestamp('revoked_at', { useTz: true });
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
}

export async function down(knex: Knex) {
  await knex.schema.dropTable('sessions');
  await knex.schema.dropTable('account_tokens');
  await knex.raw('DROP TYPE IF EXISTS account_token_type');
  await knex.schema.dropTable('accounts');
}
