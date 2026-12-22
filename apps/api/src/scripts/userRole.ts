// Setzt die Rolle eines Benutzers, z. B. fuer den ersten Admin.
// Aufruf: npm run user:role -w apps/api -- <email> <rolle>
import { pool } from '../db/client';
import { userRoleEnum } from '../db/schema';
import { HttpError } from '../http';
import { setRoleByEmail } from '../services/users';

async function main(args: string[]): Promise<void> {
  const [email, wanted] = args;
  const role = userRoleEnum.enumValues.find((value) => value === wanted);
  if (args.length !== 2 || !email || !role) {
    throw new HttpError(
      400,
      'USAGE',
      `Aufruf: npm run user:role -w apps/api -- <email> <${userRoleEnum.enumValues.join('|')}>`
    );
  }
  const user = await setRoleByEmail(email, role);
  console.log(`${user.email} hat jetzt die Rolle ${user.role}.`);
}

main(process.argv.slice(2))
  .catch((error: unknown) => {
    console.error(error instanceof HttpError ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
