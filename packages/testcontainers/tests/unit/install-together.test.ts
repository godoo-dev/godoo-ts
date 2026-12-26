import {
  ModuleLifecycleError,
  type ModulePrerequisiteInspection,
  OdooNetworkError,
  OdooSafetyError,
} from '@godoo-dev/client';
import { describe, expect, it, vi } from 'vitest';
import { installTogether, OdooTestContainer } from '../../src/odoo-container.js';

function fakeClient(rows: { id: number; name: string }[], response: unknown = {}) {
  return {
    searchRead: vi.fn(async () => rows),
    call: vi.fn(async () => response),
  };
}

function makeInspection(
  rows: { id: number; name: string; status?: 'installed' | 'uninstalled' }[],
  overrides: Partial<ModulePrerequisiteInspection> = {},
): ModulePrerequisiteInspection {
  return {
    requested: rows.map((r) => r.name),
    modules: rows.map((r) => ({
      name: r.name,
      id: r.id,
      status: r.status ?? 'installed',
      state: r.status ?? 'installed',
      dependencies: [],
      sourceAvailability: 'unknown',
      externalPrerequisites: 'unknown',
    })),
    diagnostics: [],
    closureComplete: true,
    cycleEdges: [],
    ...overrides,
  };
}

function fakeManager(
  before: ModulePrerequisiteInspection,
  after: ModulePrerequisiteInspection = before,
) {
  const inspectPrerequisites = vi.fn().mockResolvedValueOnce(before).mockResolvedValueOnce(after);
  return {
    inspectPrerequisites,
    isModuleInstalled: vi.fn(async () => false),
    installModule: vi.fn(async () => undefined),
  };
}

const TWO_ROWS = [
  { id: 4, name: 'crm' },
  { id: 9, name: 'sale' },
];
const BEFORE_ROWS = [
  { id: 4, name: 'crm', status: 'uninstalled' as const },
  { id: 9, name: 'sale', status: 'uninstalled' as const },
  { id: 12, name: 'mail', status: 'installed' as const },
];
const AFTER_ROWS = [
  { id: 4, name: 'crm', status: 'installed' as const },
  { id: 9, name: 'sale', status: 'installed' as const },
  { id: 12, name: 'mail', status: 'installed' as const },
];

describe('installTogether', () => {
  it('installs all missing modules in one operation and verifies prerequisite and postcondition closure', async () => {
    const client = fakeClient(TWO_ROWS, { type: 'ir.actions.client', tag: 'reload' });
    const manager = fakeManager(makeInspection(BEFORE_ROWS), makeInspection(AFTER_ROWS));
    const outcome = await installTogether(client as never, manager as never, ['crm', 'sale']);
    expect(outcome).toBe('installed');
    expect(client.searchRead.mock.calls).toEqual([
      [
        'ir.module.module',
        [
          ['name', 'in', ['crm', 'sale']],
          ['state', '=', 'uninstalled'],
        ],
        { fields: ['id', 'name'] },
      ],
    ]);
    expect(client.call.mock.calls).toEqual([
      ['ir.module.module', 'button_immediate_install', [[4, 9]]],
    ]);
    expect(manager.inspectPrerequisites.mock.calls).toEqual([
      [['crm', 'sale']],
      [['crm', 'sale', 'mail']],
    ]);
  });

  it.each([
    ['empty', []],
    ['single', ['crm']],
    ['duplicate', ['crm', 'crm']],
  ])('skips batch lookup for fewer than two distinct modules (%s)', async (_label, modules) => {
    const client = fakeClient(TWO_ROWS);
    const manager = fakeManager(makeInspection(BEFORE_ROWS));
    await expect(installTogether(client as never, manager as never, modules)).resolves.toBe(
      'skipped',
    );
    expect(client.searchRead).not.toHaveBeenCalled();
    expect(client.call).not.toHaveBeenCalled();
  });

  it('leaves a single missing module to the module manager', async () => {
    const client = fakeClient([{ id: 9, name: 'sale' }]);
    const manager = fakeManager(makeInspection(BEFORE_ROWS));
    await expect(installTogether(client as never, manager as never, ['crm', 'sale'])).resolves.toBe(
      'skipped',
    );
    expect(client.call).not.toHaveBeenCalled();
    expect(manager.inspectPrerequisites).not.toHaveBeenCalled();
  });

  it('rejects incomplete prerequisite closure before dispatching RPC', async () => {
    const client = fakeClient(TWO_ROWS);
    const manager = fakeManager(makeInspection(BEFORE_ROWS, { closureComplete: false }));
    await expect(
      installTogether(client as never, manager as never, ['crm', 'sale']),
    ).rejects.toBeInstanceOf(ModuleLifecycleError);
    expect(client.call).not.toHaveBeenCalled();
  });

  it('rejects mismatched ID or changed root state between lookup and inspection before dispatch', async () => {
    const client = fakeClient(TWO_ROWS);
    const changedId = fakeManager(
      makeInspection([
        { id: 4, name: 'crm', status: 'uninstalled' },
        { id: 99, name: 'sale', status: 'uninstalled' },
      ]),
    );
    await expect(
      installTogether(client as never, changedId as never, ['crm', 'sale']),
    ).rejects.toBeInstanceOf(ModuleLifecycleError);
    expect(client.call).not.toHaveBeenCalled();

    const changedState = fakeManager(
      makeInspection([
        { id: 4, name: 'crm', status: 'installed' },
        { id: 9, name: 'sale', status: 'uninstalled' },
      ]),
    );
    await expect(
      installTogether(client as never, changedState as never, ['crm', 'sale']),
    ).rejects.toBeInstanceOf(ModuleLifecycleError);
    expect(client.call).not.toHaveBeenCalled();
  });

  it('throws ModuleLifecycleError when batch install returns a deferred wizard', async () => {
    const client = fakeClient(TWO_ROWS, {
      type: 'ir.actions.act_window',
      res_model: 'base.module.upgrade',
    });
    const manager = fakeManager(makeInspection(BEFORE_ROWS), makeInspection(AFTER_ROWS));
    await expect(
      installTogether(client as never, manager as never, ['crm', 'sale']),
    ).rejects.toBeInstanceOf(ModuleLifecycleError);
  });

  it('throws ModuleLifecycleError when post-install dependency closure is incomplete', async () => {
    const client = fakeClient(TWO_ROWS, {});
    const manager = fakeManager(
      makeInspection(BEFORE_ROWS),
      makeInspection(AFTER_ROWS, { closureComplete: false }),
    );
    await expect(
      installTogether(client as never, manager as never, ['crm', 'sale']),
    ).rejects.toBeInstanceOf(ModuleLifecycleError);
  });

  it('throws ModuleLifecycleError when a module changes identity or disappears after install', async () => {
    const client = fakeClient(TWO_ROWS, {});
    const replaced = fakeManager(
      makeInspection(BEFORE_ROWS),
      makeInspection([
        { id: 4, name: 'crm', status: 'installed' },
        { id: 99, name: 'sale', status: 'installed' },
        { id: 12, name: 'mail', status: 'installed' },
      ]),
    );
    await expect(
      installTogether(client as never, replaced as never, ['crm', 'sale']),
    ).rejects.toBeInstanceOf(ModuleLifecycleError);

    const disappeared = fakeManager(
      makeInspection(BEFORE_ROWS),
      makeInspection([
        { id: 4, name: 'crm', status: 'installed' },
        { id: 9, name: 'sale', status: 'installed' },
      ]),
    );
    await expect(
      installTogether(client as never, disappeared as never, ['crm', 'sale']),
    ).rejects.toBeInstanceOf(ModuleLifecycleError);
  });

  it('propagates OdooSafetyError instead of falling back', async () => {
    const client = fakeClient(TWO_ROWS);
    const manager = fakeManager(makeInspection(BEFORE_ROWS));
    const safetyError = new OdooSafetyError({
      name: 'ir.module.module.button_immediate_install',
      level: 'WRITE',
      model: 'ir.module.module',
      description: 'denied',
    });
    client.call.mockRejectedValue(safetyError);
    await expect(installTogether(client as never, manager as never, ['crm', 'sale'])).rejects.toBe(
      safetyError,
    );
  });

  it('invokes recovery on OdooNetworkError and signals fallback', async () => {
    const client = fakeClient(TWO_ROWS);
    const manager = fakeManager(makeInspection(BEFORE_ROWS));
    const onNetworkError = vi.fn(async () => undefined);
    client.call.mockRejectedValue(
      new OdooNetworkError('connection reset', new Error('ECONNRESET')),
    );
    await expect(
      installTogether(client as never, manager as never, ['crm', 'sale'], onNetworkError),
    ).resolves.toBe('fallback');
    expect(onNetworkError).toHaveBeenCalledTimes(1);
    expect(manager.inspectPrerequisites).toHaveBeenCalledTimes(1);
  });

  it('attempts batch install then falls back to per-module installModule even if roots look installed', async () => {
    const client = fakeClient(TWO_ROWS);
    client.call.mockRejectedValue(new Error('busy'));
    const manager = fakeManager(makeInspection(BEFORE_ROWS));
    manager.isModuleInstalled.mockResolvedValue(true);
    const container = new OdooTestContainer({ modules: ['crm', 'sale'] });
    await (
      container as unknown as {
        installModules: (
          client: unknown,
          moduleManager: unknown,
          modules: string[],
          url: string,
        ) => Promise<void>;
      }
    ).installModules(client, manager, ['crm', 'sale'], 'http://127.0.0.1:8069');
    expect(client.call.mock.calls).toEqual([
      ['ir.module.module', 'button_immediate_install', [[4, 9]]],
    ]);
    expect(manager.installModule.mock.calls).toEqual([['crm'], ['sale']]);
    expect(client.call.mock.invocationCallOrder[0]).toBeLessThan(
      manager.installModule.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
  });
});
