import { afterEach, expect, it, vi } from 'vitest';
import {
  OdooAccessError,
  OdooAuthError,
  OdooClient,
  OdooNetworkError,
  OdooProtocolError,
  OdooRpcError,
} from '../src/index';

afterEach(() => vi.unstubAllGlobals());

const config = { url: 'https://odoo.invalid', database: 'db', username: 'user', password: 'pw' };

it('uses the configured fetch or looks up the global fetch when sending the request', async () => {
  const injected = vi.fn(async () => Response.json({ jsonrpc: '2.0', id: 1, result: 7 }));
  vi.stubGlobal('fetch', vi.fn());
  const custom = new OdooClient({ ...config, fetch: injected });
  const standard = new OdooClient(config);
  const globalFetch = vi.fn(async () => Response.json({ jsonrpc: '2.0', id: 1, result: 8 }));
  vi.stubGlobal('fetch', globalFetch);

  expect((await custom.authenticate()).uid).toBe(7);
  expect((await standard.authenticate()).uid).toBe(8);
  expect(injected).toHaveBeenCalledTimes(1);
  expect(injected.mock.contexts[0]).toBeUndefined();
  expect(globalFetch).toHaveBeenCalledTimes(1);
});

it.each([502, 503, 504])('reports HTTP %i during sign-in as a network error', async (status) => {
  const client = new OdooClient({ ...config, fetch: async () => new Response(null, { status }) });
  const login = client.authenticate();
  await expect(login).rejects.toBeInstanceOf(OdooNetworkError);
  await expect(login).rejects.toThrow(`HTTP ${status}`);
});

it('preserves the cause of a failed sign-in request', async () => {
  const cause = new TypeError('fetch failed');
  const client = new OdooClient({ ...config, fetch: vi.fn().mockRejectedValue(cause) });
  const login = client.authenticate();
  await expect(login).rejects.toBeInstanceOf(OdooNetworkError);
  await expect(login).rejects.toHaveProperty('cause', cause);
});

it('reports a mismatched sign-in response ID as a protocol error', async () => {
  const client = new OdooClient({
    ...config,
    fetch: async () => Response.json({ jsonrpc: '2.0', id: 2, result: 7 }),
  });
  await expect(client.authenticate()).rejects.toBeInstanceOf(OdooProtocolError);
});

it.each([
  { result: false },
  {
    error: { code: 100, message: 'Access denied', data: { name: 'odoo.exceptions.AccessDenied' } },
  },
])('reports a refused login as an authentication error (%j)', async (reply) => {
  const client = new OdooClient({
    ...config,
    fetch: async () => Response.json({ jsonrpc: '2.0', id: 1, ...reply }),
  });
  await expect(client.authenticate()).rejects.toBeInstanceOf(OdooAuthError);
});

it.each([
  ['psycopg2.OperationalError', OdooRpcError],
  ['odoo.exceptions.AccessError', OdooAccessError],
])('preserves %s reported during sign-in', async (name, errorClass) => {
  const data = { name, message: 'Server failure' };
  const client = new OdooClient({
    ...config,
    fetch: async () =>
      Response.json({
        jsonrpc: '2.0',
        id: 1,
        error: { code: 200, message: 'Odoo Server Error', data },
      }),
  });
  const error = await client.authenticate().catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(errorClass);
  expect(error).not.toBeInstanceOf(OdooAuthError);
  expect(error).toMatchObject({ message: 'Server failure', code: '200', data });
  expect(client.isAuthenticated()).toBe(false);
  expect(client.getSession()).toBeNull();
});
