import { OdooClient } from '@godoo-dev/client';

/** Log in to the Odoo that integration-setup.ts started. */
export async function connect() {
  const { ODOO_URL: url, ODOO_DB_NAME: database } = process.env;
  if (!url || !database) throw new Error('integration-setup.ts did not start Odoo');
  const client = new OdooClient({ url, database, username: 'admin', password: 'admin' });
  await client.authenticate();
  return { client, url, database };
}
