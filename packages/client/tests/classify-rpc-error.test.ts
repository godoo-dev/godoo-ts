import { describe, expect, it, vi } from 'vitest';
import * as client from '../src';

// A second module instance reproduces the constructor split from an isolated tsx loader.
vi.resetModules();
const foreign = await import('../src/types/errors');

describe.each([
  ['local', client],
  ['isolated', foreign],
] as const)('%s client errors', (source, errors) => {
  it.each([
    'OdooValidationError',
    'OdooAccessError',
    'OdooMissingError',
    'OdooAuthError',
    'OdooRpcError',
  ] as const)('recognizes %s', (kind) => {
    const error = new errors[kind]('rejected');
    expect(error instanceof client.OdooRpcError).toBe(source === 'local');
    expect(client.classifyOdooRpcError(error)).toEqual({ kind });
  });

  it('distinguishes UserError and preserves the first argument without coercion', () => {
    const error = new errors.OdooValidationError('rejected', {
      code: '200',
      data: { name: 'odoo.exceptions.UserError', arguments: [0, 'later'] },
    });
    const result: client.ClassifiedOdooRpcError | undefined = client.classifyOdooRpcError(error);
    expect(result).toEqual({
      kind: 'OdooValidationError',
      code: '200',
      exceptionName: 'odoo.exceptions.UserError',
      firstArgument: 0,
    });
  });

  it('keeps generic RPC codes and ignores malformed exception metadata', () => {
    const error = new errors.OdooRpcError('failed', {
      code: '-32000',
      data: { name: 7, arguments: 'message' },
    });
    expect(client.classifyOdooRpcError(error)).toEqual({ kind: 'OdooRpcError', code: '-32000' });
  });

  it('excludes network, timeout and protocol failures', () => {
    for (const error of [
      new errors.OdooNetworkError('reset', new Error()),
      new errors.OdooTimeoutError('timeout', new Error()),
      new errors.OdooProtocolError('bad response'),
    ]) {
      expect(client.classifyOdooRpcError(error)).toBeUndefined();
      error.name = 'OdooRpcError';
      expect(client.classifyOdooRpcError(error)).toBeUndefined();
    }
  });
});

class Lookalike extends Error {
  name = 'OdooRpcError';
  code: unknown = undefined;
  data: unknown = undefined;
  toJSON() {
    return { error: 'RPC_ERROR', message: this.message };
  }
}

describe('unrecognized values', () => {
  it.each([
    null,
    new Error('ordinary'),
    Object.assign(new Error(), { name: 'OdooRpcError' }),
    Object.assign(Object.create(Lookalike.prototype), new Lookalike()),
    Object.assign(Object.create(Lookalike.prototype), new Lookalike(), {
      [Symbol.toStringTag]: 'Error',
    }),
    Object.assign(new Lookalike(), { name: ['OdooRpcError'] }),
    Object.assign(new Lookalike(), { code: 200 }),
    Object.assign(new Lookalike(), { data: [] }),
    Object.assign(new Lookalike(), { toJSON: Lookalike.prototype.toJSON }),
  ])('rejects invalid shape %#', (error) => {
    expect(client.classifyOdooRpcError(error)).toBeUndefined();
  });

  it('requires own code and data fields', () => {
    for (const key of ['code', 'data']) {
      const error = new Lookalike();
      Reflect.deleteProperty(error, key);
      expect(client.classifyOdooRpcError(error)).toBeUndefined();
    }
  });

  it('checks both the serialized tag and message', () => {
    expect(client.classifyOdooRpcError(new Lookalike())).toEqual({ kind: 'OdooRpcError' });
    class WrongMessage extends Lookalike {
      toJSON() {
        return { error: 'RPC_ERROR', message: 'different' };
      }
    }
    expect(client.classifyOdooRpcError(new WrongMessage())).toBeUndefined();
    expect(
      client.classifyOdooRpcError(Object.assign(new Lookalike(), { name: 'OdooAuthError' })),
    ).toBeUndefined();
  });

  it('returns undefined if serialization or a metadata getter throws', () => {
    class Broken extends Lookalike {
      toJSON(): never {
        throw new Error('serialization failed');
      }
    }
    const data = Object.defineProperty({}, 'name', {
      get() {
        throw new Error('unreadable');
      },
    });
    expect(client.classifyOdooRpcError(new Broken())).toBeUndefined();
    expect(
      client.classifyOdooRpcError(new client.OdooRpcError('failed', { data })),
    ).toBeUndefined();
  });
});
