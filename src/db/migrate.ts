import { db } from './knex.js';

const command = process.argv[2] ?? 'latest';

async function run() {
  if (command === 'latest') {
    const [batch, files] = await db.migrate.latest();
    console.log(files.length ? `Batch ${batch}: ${files.join(', ')}` : 'Already up to date');
  } else if (command === 'rollback') {
    const [batch, files] = await db.migrate.rollback();
    console.log(files.length ? `Rolled back batch ${batch}: ${files.join(', ')}` : 'Nothing to roll back');
  } else {
    throw new Error(`Unknown command "${command}". Use "latest" or "rollback".`);
  }
}

run()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.destroy());
