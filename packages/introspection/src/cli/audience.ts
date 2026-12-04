import { OdooAccessError, OdooAuthError, OdooClient } from '@godoo-dev/client';
import { scanFieldAudience, unsupportedAudienceVersion } from '../audience/scan.js';

/** CLI machine interface. Standard output is exclusively the versioned JSON. */
export async function audienceManifest(): Promise<void> {
  const {
    ODOO_URL: url,
    ODOO_DB: database,
    ODOO_USER: username,
    ODOO_PASSWORD: password,
  } = process.env;
  if (!url || !database || !username || !password) {
    throw new Error('Set ODOO_URL, ODOO_DB, ODOO_USER and ODOO_PASSWORD for the metadata identity');
  }
  const client = new OdooClient({
    url,
    database,
    username,
    password,
    fetch: (input, init) => fetch(input, { ...init, redirect: 'error' }),
  });
  try {
    const session = await client.authenticate();
    if (session.db !== database) throw new Error('Unexpected Odoo database');
    const manifest = await scanFieldAudience(client, { url, database });
    console.log(JSON.stringify(manifest));
  } catch (error) {
    if (error instanceof OdooAuthError || error instanceof OdooAccessError) {
      console.error('The metadata identity could not authenticate or read required Odoo metadata');
      process.exitCode = 4;
    } else if (error instanceof Error && error.message === unsupportedAudienceVersion) {
      console.error(unsupportedAudienceVersion);
      process.exitCode = 3;
    } else {
      console.error('Could not scan field audiences for the configured database');
      process.exitCode = 1;
    }
  } finally {
    client.logout();
  }
}
