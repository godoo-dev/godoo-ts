import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { required } from '../../../scripts/test-assertions.js';
import { OdooClient } from '../src/client/odoo-client.js';
import { documentRead, documentSave, documentSearchRead } from '../src/documents.js';
import { OdooAuthError, OdooRpcError } from '../src/types/errors.js';

describe('OdooClient RPC Integration', () => {
  const odooUrl = process.env.ODOO_URL || 'http://localhost:8069';
  const odooDb = process.env.ODOO_DB_NAME || 'odoo';
  const odooUser = process.env.ODOO_DB_USER || 'admin';
  const odooPassword = process.env.ODOO_DB_PASSWORD || 'admin';

  describe('authentication', () => {
    it('should authenticate with valid credentials', async () => {
      const client = new OdooClient({
        url: odooUrl,
        database: odooDb,
        username: odooUser,
        password: odooPassword,
      });

      try {
        const session = await client.authenticate();

        expect(session).toBeDefined();
        expect(session.uid).toBeGreaterThan(0);
        expect(session.db).toBe(odooDb);
        expect(client.isAuthenticated()).toBe(true);
        expect(client.getSession()?.uid).toBe(session.uid);
        expect(client.getSession()?.db).toBe(odooDb);
      } finally {
        client.logout();
      }
    });

    it('should fail with invalid credentials', async () => {
      const client = new OdooClient({
        url: odooUrl,
        database: odooDb,
        username: 'invalid_user',
        password: 'invalid_password',
      });

      await expect(client.authenticate()).rejects.toThrow(OdooAuthError);
    });

    it('should not report a wrong database name as refused credentials', async () => {
      const client = new OdooClient({
        url: odooUrl,
        database: 'godoo_no_such_database',
        username: odooUser,
        password: odooPassword,
      });

      const error = await client.authenticate().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(OdooRpcError);
      expect(error).not.toBeInstanceOf(OdooAuthError);
      expect(error).toHaveProperty('data.name', 'psycopg2.OperationalError');
    });

    it('should prevent calls before authentication', async () => {
      const client = new OdooClient({
        url: odooUrl,
        database: odooDb,
        username: odooUser,
        password: odooPassword,
      });

      await expect(client.search('res.partner')).rejects.toThrow(OdooAuthError);
    });
  });

  describe('basic operations', () => {
    let client: OdooClient;

    beforeAll(async () => {
      client = new OdooClient({
        url: odooUrl,
        database: odooDb,
        username: odooUser,
        password: odooPassword,
      });
      await client.authenticate();
    });

    afterAll(() => {
      client.logout();
    });

    it('saves and projects a partner with an inline tag', async () => {
      const model = 'res.partner';
      const specification = { name: {}, category_id: { fields: { name: {} } } };
      type Partner = { id: number; category_id: { id: number; name: string }[] };
      const [row] = await documentSave<Partner>(
        client,
        model,
        {
          name: 'Example',
          category_id: { $commands: [{ op: 'create', values: { name: 'Visitor' } }] },
        },
        { specification, validate: true },
      );
      const { id, category_id } = required(row);
      try {
        expect(category_id).toMatchObject([{ name: 'Visitor' }]);
        await documentSave(client, model, { name: 'Example Ltd' }, { id, specification });
        const rows = await documentRead(client, model, id, { specification });
        expect(rows).toMatchObject([{ id, name: 'Example Ltd', category_id }]);
        const page = await documentSearchRead(client, model, [['id', '=', id]], {
          specification,
          limit: 1,
        });
        expect(page.records).toEqual(rows);
      } finally {
        await client.unlink(model, [id]);
        await client.unlink('res.partner.category', [required(category_id[0]).id]);
      }
    });

    it('returns record rows through the generic call API', async () => {
      const id = await client.create('res.partner', { name: 'Godoo client call partner' });
      try {
        const rows = await client.call<Array<{ id: number; display_name: string }>>(
          'res.partner',
          'read',
          [[id], ['display_name']],
          {},
        );
        expect(Array.isArray(rows)).toBe(true);
        expect(rows).toHaveLength(1);
        expect(required(rows[0]).id).toBe(id);
        expect(required(rows[0]).display_name.length).toBeGreaterThan(0);
      } finally {
        await client.unlink('res.partner', [id]);
      }
    });

    it('returns null when the method returns None', async () => {
      const model = 'res.partner.category';
      const id = await client.create(model, { name: 'Godoo client archive tag' });
      try {
        expect(await client.call(model, 'action_archive', [[id]])).toBeNull();
        expect(await client.read(model, [id], ['active'])).toMatchObject([{ id, active: false }]);
      } finally {
        await client.unlink(model, [id]);
      }
    });

    it('should search for records', async () => {
      const ids = await client.search('res.partner', [['is_company', '=', true]]);

      expect(Array.isArray(ids)).toBe(true);
      expect(ids.length).toBeGreaterThanOrEqual(0);
    });

    it('should read records', async () => {
      const ids = await client.search('res.partner', [], { limit: 1 });

      if (ids.length > 0) {
        const records = await client.read('res.partner', [required(ids[0])], ['id', 'name']);

        expect(Array.isArray(records)).toBe(true);
        expect(records.length).toBe(1);
        expect(records[0]).toHaveProperty('id');
        expect(records[0]).toHaveProperty('name');
      }
    });

    it('should search and read in one call', async () => {
      const records = await client.searchRead('res.partner', [], {
        fields: ['id', 'name'],
        limit: 5,
      });

      expect(Array.isArray(records)).toBe(true);
      records.forEach((record) => {
        expect(record).toHaveProperty('id');
        expect(record).toHaveProperty('name');
      });
    });
  });
});
