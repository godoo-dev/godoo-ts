import { describe, expect, it, vi } from 'vitest';
import {
  type DocumentCommands,
  documentRead,
  documentSave,
  documentSchema,
  documentSearchRead,
  OdooValidationError,
} from '../src';
import { createBoundClient } from '../src/portable';

const context = { lang: 'fr_FR' };
const specification = { lines: { fields: { name: {} } } };
const order = {
  lines: { type: 'one2many', relation: 'line' },
  name: { type: 'char' },
  total: { type: 'float', readonly: true },
};
const line = { parent: { type: 'many2one', relation: 'order' }, name: { type: 'char' } };

describe('documents', () => {
  it('passes projections, context and paging through read-only RPCs', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce([{ id: 7 }])
      .mockResolvedValueOnce({ records: [], length: 0 });
    const options = { specification, context };
    expect(await documentRead({ call }, 'order', 7, options)).toEqual([{ id: 7 }]);
    expect(call).toHaveBeenCalledWith('order', 'web_read', [[7]], options, { safetyLevel: 'READ' });
    const domain: [string, string, string][] = [['name', '=', 'A']];
    const search = { ...options, limit: 3, offset: 1, order: 'id' };
    expect(await documentSearchRead({ call }, 'order', domain, search)).toEqual({
      records: [],
      length: 0,
    });
    expect(call).toHaveBeenCalledWith(
      'order',
      'web_search_read',
      [],
      { domain, ...search },
      { safetyLevel: 'READ' },
    );
  });

  it('encodes ordered operations and nested values into one create without metadata calls', async () => {
    const call = vi.fn().mockResolvedValue([{ id: 7 }]);
    const lines: DocumentCommands = {
      $commands: [
        { op: 'create', values: { tags: { $commands: [{ op: 'link', id: 9 }] } } },
        { op: 'update', id: 1, values: { name: 'A' } },
        { op: 'delete', id: 2 },
        { op: 'unlink', id: 3 },
        { op: 'link', id: 4 },
        { op: 'clear' },
        { op: 'set', ids: [5, 6] },
      ],
    };
    const extra = { tags: [1, 2], data: { op: 'clear' } };
    expect(
      await documentSave({ call }, 'order', { lines, ...extra }, { context, specification }),
    ).toEqual([{ id: 7 }]);
    expect(call).toHaveBeenCalledExactlyOnceWith(
      'order',
      'web_save',
      [
        [],
        {
          ...extra,
          lines: [
            [0, 0, { tags: [[4, 9, 0]] }],
            [1, 1, { name: 'A' }],
            [2, 2, 0],
            [3, 3, 0],
            [4, 4, 0],
            [5, 0, 0],
            [6, 0, [5, 6]],
          ],
        },
      ],
      { specification, context },
    );
  });

  it('rejects empty or invalid read targets and invalid update IDs before dispatch', async () => {
    const call = vi.fn();
    await expect(documentRead({ call }, 'order', [])).rejects.toThrow(OdooValidationError);
    await expect(documentRead({ call }, 'order', [1, -2])).rejects.toThrow(OdooValidationError);
    await expect(documentSave({ call }, 'order', {}, { id: 0 })).rejects.toThrow(
      OdooValidationError,
    );
    expect(call).not.toHaveBeenCalled();
  });

  it('guards schema options supplied by JavaScript callers', async () => {
    const call = vi.fn();
    // @ts-expect-error Runtime callers can supply an invalid depth.
    await expect(documentSchema({ call }, 'order', { depth: -1 })).rejects.toThrow(
      OdooValidationError,
    );
    // @ts-expect-error Runtime callers can supply an unknown detail level.
    await expect(documentSchema({ call }, 'order', { detail: 'other' })).rejects.toThrow(
      OdooValidationError,
    );
    expect(call).not.toHaveBeenCalled();
  });

  it('keeps the write guard for updates', async () => {
    const rpc = vi.fn();
    const confirm = vi.fn().mockResolvedValue(false);
    await expect(
      documentSave(
        createBoundClient({ rpc, safety: { confirm } }),
        'order',
        { name: 'A' },
        { id: 1 },
      ),
    ).rejects.toThrow();
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ level: 'WRITE' }));
    expect(rpc).not.toHaveBeenCalled();
  });

  it('bounds cycles and fetches each model once per schema', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce(order)
      .mockResolvedValueOnce(order)
      .mockResolvedValueOnce(line);
    expect(await documentSchema({ call }, 'order')).toEqual({ model: 'order', fields: order });
    const attributes = ['type', 'relation', 'required', 'readonly', 'selection'];
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith('order', 'fields_get', [], { attributes });
    const schema = await documentSchema({ call }, 'order', { depth: 2, detail: 'full', context });
    expect(schema.fields.lines?.fields?.parent?.fields).toEqual(order);
    expect(call).toHaveBeenCalledTimes(3);
    expect(call).toHaveBeenLastCalledWith('line', 'fields_get', [], {
      attributes: [...attributes, 'string', 'help'],
      context,
    });
  });

  it('validates just the models used before one update', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce(order)
      .mockResolvedValueOnce(line)
      .mockResolvedValueOnce([]);
    const lines = {
      $commands: [
        { op: 'create', values: { name: 'A' } },
        { op: 'update', id: 3, values: { name: 'B' } },
      ],
    };
    await documentSave({ call }, 'order', { lines }, { id: 7, validate: true, context });
    expect(call).toHaveBeenCalledTimes(3);
    expect(call).toHaveBeenLastCalledWith(
      'order',
      'web_save',
      [
        [7],
        {
          lines: [
            [0, 0, { name: 'A' }],
            [1, 3, { name: 'B' }],
          ],
        },
      ],
      { specification: {}, context },
    );
  });

  it.each([
    [{ total: 1 }, 'order.total'],
    [{ missing: 1 }, 'order.missing'],
    [{ name: { $commands: [] } }, 'One2many or Many2many: order.name'],
    [{ lines: { $commands: [{ op: 'create', values: { missing: 1 } }] } }, 'line.missing'],
  ] as const)('blocks invalid fields %j', async (values, message) => {
    const call = vi.fn().mockResolvedValueOnce(order).mockResolvedValueOnce(line);
    await expect(documentSave({ call }, 'order', values, { validate: true })).rejects.toThrow(
      message,
    );
    expect(call.mock.calls.every(([, method]) => method === 'fields_get')).toBe(true);
  });

  it.each([
    { $commands: null },
    { $commands: [], extra: true },
    ...[
      { op: 'link', id: 0 },
      { op: 'clear', id: 3 },
      { op: 'set', ids: [-1] },
      { op: 'create', values: [] },
      { op: 'typo' },
    ].map((item) => ({ $commands: [item] })),
  ])('rejects malformed commands %j without RPC', async (lines) => {
    const call = vi.fn();
    await expect(documentSave({ call }, 'order', { lines })).rejects.toThrow(OdooValidationError);
    expect(call).not.toHaveBeenCalled();
  });
});
