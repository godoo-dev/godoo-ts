import { type StartedOdooContainer, startOdoo } from '@godoo-dev/testcontainers';

let odoo: StartedOdooContainer | undefined;

/** One Odoo serves every integration file, as in the client package. */
export async function setup(): Promise<void> {
  odoo = await startOdoo({ modules: ['project'], snapshot: false });
  process.env.ODOO_URL = odoo.url;
  process.env.ODOO_DB_NAME = odoo.database;
}

export async function teardown(): Promise<void> {
  await odoo?.cleanup();
  odoo = undefined;
}
