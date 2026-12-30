import { inspect } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { runCli } from '../src/cli/index.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('omits server diagnostics when Odoo reports an error during sign-in', async () => {
  const data = {
    name: 'psycopg2.OperationalError',
    message: 'database unavailable',
    debug: 'server-traceback',
  };
  vi.stubGlobal('fetch', async () =>
    Response.json({ jsonrpc: '2.0', id: 1, error: { code: 200, message: 'Odoo error', data } }),
  );
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const stderr = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

  await runCli(['generate', '--url', 'https://odoo.invalid', '--db', 'db', '--password', 'pw']);

  const output = inspect(stderr.mock.calls, { depth: null });
  expect(output).toContain('Failed to authenticate: database unavailable');
  expect(output).not.toContain('server-traceback');
  expect(exit).toHaveBeenCalledWith(1);
});
