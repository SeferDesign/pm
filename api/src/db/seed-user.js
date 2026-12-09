// Creates the one person who signs in to pm, from the environment: SEED_USER_EMAIL, SEED_USER_PASSWORD and optionally
// SEED_USER_FIRST_NAME and SEED_USER_LAST_NAME (see .env.sample). The local stack makes this user on every start (the password
// defaults to `example123` there, and only there); in production there is no default, so `npm run cloud -- user:create` passes
// them in. Safe to rerun: an existing user is left as it is.
import bcrypt from 'bcryptjs';
import { fileURLToPath } from 'node:url';
import { getPool } from './pool.js';
import { initializeSchema } from './schema.js';

export const seedEmail = (env = process.env) => (env.SEED_USER_EMAIL || '').trim().toLowerCase();

/** Whether a user can be made: an email, and a password of at least 8 characters. */
export async function seedUser(database, password = process.env.SEED_USER_PASSWORD ?? (process.env.NODE_ENV === 'production' ? null : 'example123')) {
  const email = seedEmail();
  if (!email || typeof password !== 'string' || password.length < 8) return false;
  const encryptedPassword = await bcrypt.hash(password, 10);
  await database.execute(
    `INSERT INTO users (email, encrypted_password, first_name, last_name, otp_required_for_login)
     VALUES (?, ?, ?, ?, FALSE) ON DUPLICATE KEY UPDATE id = id`,
    [email, encryptedPassword, process.env.SEED_USER_FIRST_NAME || '', process.env.SEED_USER_LAST_NAME || '']
  );
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const database = getPool();
    await initializeSchema(database);
    if (!await seedUser(database)) throw new Error('Set SEED_USER_EMAIL and SEED_USER_PASSWORD (at least 8 characters) to create the user.');
    console.log(`${seedEmail()} can sign in.`);
    await database.end();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
