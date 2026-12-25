/**
 * Unit tests for accounting service — pure logic, no Odoo needed.
 *
 * Tests cover:
 * - m2o helpers (via isClosingEntryFromLines)
 * - Cash account extraction from journal data
 * - Partner resolution logic (cash line, counterpart, batch)
 * - Closing entry detection from pre-loaded lines
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { required } from '../../../scripts/test-assertions.js';
import type { OdooClient } from '../src/index.js';

import { isClosingEntryFromLines } from '../src/services/accounting/functions.js';

// ── isClosingEntryFromLines ──────────────────────────────────────────

describe('isClosingEntryFromLines', () => {
  it('should detect closing entries with 129x account code', () => {
    const lines: { account_id: [number, string] }[] = [
      { account_id: [100, '1290 Resultado del ejercicio'] },
      { account_id: [200, '7000 Ventas'] },
    ];
    expect(isClosingEntryFromLines(lines)).toBe(true);
  });

  it('should detect 1291, 1292 etc. as closing', () => {
    const lines: { account_id: [number, string] }[] = [
      { account_id: [100, '1291 Pérdidas y ganancias'] },
      { account_id: [200, '6400 Sueldos y salarios'] },
    ];
    expect(isClosingEntryFromLines(lines)).toBe(true);
  });

  it('should NOT flag regular entries as closing', () => {
    const lines: { account_id: [number, string] }[] = [
      { account_id: [100, '6400 Sueldos y salarios'] },
      { account_id: [200, '4100 Proveedores'] },
      { account_id: [300, '5720 Banco'] },
    ];
    expect(isClosingEntryFromLines(lines)).toBe(false);
  });

  it('should handle empty lines array', () => {
    expect(isClosingEntryFromLines([])).toBe(false);
  });

  it('should handle accounts starting with 12 but not 129', () => {
    const lines: { account_id: [number, string] }[] = [
      { account_id: [100, '1200 Capital'] },
      { account_id: [200, '1210 Reservas'] },
    ];
    expect(isClosingEntryFromLines(lines)).toBe(false);
  });

  it('should handle accounts where 129 appears mid-string', () => {
    // Account name has 129 in it but doesn't START with 129
    const lines: { account_id: [number, string] }[] = [{ account_id: [100, '41290 Some account'] }];
    expect(isClosingEntryFromLines(lines)).toBe(false);
  });
});

// ── discoverCashAccounts (with mock client) ─────────────────────────

describe('discoverCashAccounts', () => {
  let discoverCashAccounts: typeof import('../src/services/accounting/functions.js').discoverCashAccounts;

  beforeAll(async () => {
    const mod = await import('../src/services/accounting/functions');
    discoverCashAccounts = mod.discoverCashAccounts;
  });

  it('should extract account IDs from journal default_account_id', async () => {
    const mockClient = {
      searchRead: async () => [
        {
          id: 1,
          name: 'Banco Santander',
          default_account_id: [57, '5720 Banco Santander'],
          type: 'bank',
        },
        { id: 2, name: 'Caja', default_account_id: [58, '5700 Caja'], type: 'cash' },
      ],
    } as unknown as OdooClient;

    const accounts = await discoverCashAccounts(mockClient);

    expect(accounts).toHaveLength(2);
    expect(accounts[0]).toEqual({
      accountId: 57,
      accountName: '5720 Banco Santander',
      journalId: 1,
      journalName: 'Banco Santander',
      journalType: 'bank',
    });
    expect(accounts[1]).toEqual({
      accountId: 58,
      accountName: '5700 Caja',
      journalId: 2,
      journalName: 'Caja',
      journalType: 'cash',
    });
  });

  it('should skip journals without default_account_id', async () => {
    const mockClient = {
      searchRead: async () => [
        { id: 1, name: 'Banco', default_account_id: [57, '5720 Banco'], type: 'bank' },
        { id: 2, name: 'Broken Journal', default_account_id: false, type: 'bank' },
      ],
    } as unknown as OdooClient;

    const accounts = await discoverCashAccounts(mockClient);
    expect(accounts).toHaveLength(1);
    expect(required(accounts[0]).journalName).toBe('Banco');
  });

  it('should return empty array when no bank/cash journals exist', async () => {
    const mockClient = {
      searchRead: async () => [],
    } as unknown as OdooClient;

    const accounts = await discoverCashAccounts(mockClient);
    expect(accounts).toEqual([]);
  });
});

// ── getCashAccountIds ───────────────────────────────────────────────

describe('getCashAccountIds', () => {
  let getCashAccountIds: typeof import('../src/services/accounting/functions.js').getCashAccountIds;

  beforeAll(async () => {
    const mod = await import('../src/services/accounting/functions');
    getCashAccountIds = mod.getCashAccountIds;
  });

  it('should return just the account IDs', async () => {
    const mockClient = {
      searchRead: async () => [
        { id: 1, name: 'Banco', default_account_id: [57, '5720 Banco'], type: 'bank' },
        { id: 2, name: 'Caja', default_account_id: [58, '5700 Caja'], type: 'cash' },
      ],
    } as unknown as OdooClient;

    const ids = await getCashAccountIds(mockClient);
    expect(ids).toEqual([57, 58]);
  });
});

// ── resolvePartnerFromMove ──────────────────────────────────────────

describe('resolvePartnerFromMove', () => {
  let resolvePartnerFromMove: typeof import('../src/services/accounting/functions.js').resolvePartnerFromMove;

  beforeAll(async () => {
    const mod = await import('../src/services/accounting/functions');
    resolvePartnerFromMove = mod.resolvePartnerFromMove;
  });

  it('should resolve partner from cash line when present', async () => {
    const mockClient = {
      searchRead: async () => [
        {
          id: 1,
          account_id: [57, '5720 Banco'],
          partner_id: [10, 'Partner A'],
          debit: 0,
          credit: 1000,
        },
        {
          id: 2,
          account_id: [41, '4100 Proveedores'],
          partner_id: [10, 'Partner A'],
          debit: 1000,
          credit: 0,
        },
      ],
    } as unknown as OdooClient;

    const result = await resolvePartnerFromMove(mockClient, 1, [57]);
    expect(result.partnerId).toBe(10);
    expect(result.partnerName).toBe('Partner A');
    expect(result.source).toBe('cash_line');
    expect(result.isBatchPayment).toBe(false);
  });

  it('should fall back to counterpart when cash line has no partner', async () => {
    const mockClient = {
      searchRead: async () => [
        { id: 1, account_id: [57, '5720 Banco'], partner_id: false, debit: 0, credit: 1000 },
        {
          id: 2,
          account_id: [41, '4100 Proveedores'],
          partner_id: [10, 'Partner A'],
          debit: 1000,
          credit: 0,
        },
      ],
    } as unknown as OdooClient;

    const result = await resolvePartnerFromMove(mockClient, 1, [57]);
    expect(result.partnerId).toBe(10);
    expect(result.partnerName).toBe('Partner A');
    expect(result.source).toBe('counterpart');
    expect(result.isBatchPayment).toBe(false);
  });

  it('should detect batch payments (multiple partners on counterparts)', async () => {
    const mockClient = {
      searchRead: async () => [
        { id: 1, account_id: [57, '5720 Banco'], partner_id: false, debit: 0, credit: 3000 },
        {
          id: 2,
          account_id: [41, '4100 Proveedores'],
          partner_id: [10, 'Partner A'],
          debit: 2000,
          credit: 0,
        },
        {
          id: 3,
          account_id: [41, '4100 Proveedores'],
          partner_id: [20, 'Partner B'],
          debit: 1000,
          credit: 0,
        },
      ],
    } as unknown as OdooClient;

    const result = await resolvePartnerFromMove(mockClient, 1, [57]);
    expect(result.isBatchPayment).toBe(true);
    expect(result.allPartnerIds).toContain(10);
    expect(result.allPartnerIds).toContain(20);
    expect(result.allPartnerIds).toHaveLength(2);
    // Main partner is the one with the largest amount
    expect(result.partnerId).toBe(10);
    expect(result.source).toBe('counterpart');
  });

  it('should return none when no partner found anywhere', async () => {
    const mockClient = {
      searchRead: async () => [
        { id: 1, account_id: [57, '5720 Banco'], partner_id: false, debit: 0, credit: 1000 },
        { id: 2, account_id: [41, '4100 Proveedores'], partner_id: false, debit: 1000, credit: 0 },
      ],
    } as unknown as OdooClient;

    const result = await resolvePartnerFromMove(mockClient, 1, [57]);
    expect(result.partnerId).toBe(false);
    expect(result.partnerName).toBe(false);
    expect(result.source).toBe('none');
    expect(result.isBatchPayment).toBe(false);
    expect(result.allPartnerIds).toEqual([]);
  });

  it('should deduplicate partner IDs in batch payments', async () => {
    const mockClient = {
      searchRead: async () => [
        { id: 1, account_id: [57, '5720 Banco'], partner_id: false, debit: 0, credit: 3000 },
        { id: 2, account_id: [41, '4100'], partner_id: [10, 'Partner A'], debit: 1000, credit: 0 },
        { id: 3, account_id: [42, '4110'], partner_id: [10, 'Partner A'], debit: 1000, credit: 0 },
        { id: 4, account_id: [43, '4750'], partner_id: [10, 'Partner A'], debit: 1000, credit: 0 },
      ],
    } as unknown as OdooClient;

    const result = await resolvePartnerFromMove(mockClient, 1, [57]);
    expect(result.isBatchPayment).toBe(false); // Same partner on all lines
    expect(result.allPartnerIds).toEqual([10]);
  });
});

// ── traceReconciliation (with mock) ─────────────────────────────────

describe('traceReconciliation', () => {
  let traceReconciliation: typeof import('../src/services/accounting/functions.js').traceReconciliation;

  beforeAll(async () => {
    const mod = await import('../src/services/accounting/functions');
    traceReconciliation = mod.traceReconciliation;
  });

  it('should group lines by reconciliation and extract unique move IDs', async () => {
    const mockClient = {
      searchRead: async () => [
        {
          id: 1,
          move_id: [100, 'INV/2025/001'],
          account_id: [41, '4300 Clientes'],
          partner_id: [10, 'Customer'],
          debit: 0,
          credit: 1000,
          balance: -1000,
          date: '2025-01-15',
        },
        {
          id: 2,
          move_id: [200, 'BNK/2025/050'],
          account_id: [41, '4300 Clientes'],
          partner_id: [10, 'Customer'],
          debit: 1000,
          credit: 0,
          balance: 1000,
          date: '2025-02-01',
        },
      ],
    } as unknown as OdooClient;

    const result = await traceReconciliation(mockClient, 42);
    expect(result.reconcileId).toBe(42);
    expect(result.lines).toHaveLength(2);
    expect(result.moveIds).toEqual([100, 200]);
    expect(required(result.lines[0]).moveName).toBe('INV/2025/001');
    expect(required(result.lines[1]).moveName).toBe('BNK/2025/050');
    expect(required(result.lines[0]).partnerId).toBe(10);
  });

  it('should handle lines without partner', async () => {
    const mockClient = {
      searchRead: async () => [
        {
          id: 1,
          move_id: [100, 'MISC/001'],
          account_id: [55, '5550 Transit'],
          partner_id: false,
          debit: 500,
          credit: 0,
          balance: 500,
          date: '2025-03-01',
        },
      ],
    } as unknown as OdooClient;

    const result = await traceReconciliation(mockClient, 99);
    expect(required(result.lines[0]).partnerId).toBe(false);
    expect(required(result.lines[0]).partnerName).toBe(false);
  });
});

// ── calculateDaysToPay (with mock) ──────────────────────────────────

describe('calculateDaysToPay', () => {
  let calculateDaysToPay: typeof import('../src/services/accounting/functions.js').calculateDaysToPay;

  beforeAll(async () => {
    const mod = await import('../src/services/accounting/functions');
    calculateDaysToPay = mod.calculateDaysToPay;
  });

  const INVOICE = 1;
  type Row = Record<string, unknown>;

  const line = (id: number, move: number, date: string, extra: Row = {}): Row => ({
    id,
    move_id: [move, 'move'],
    date,
    reconciled: true,
    full_reconcile_id: [42, 'A42'],
    'account_id.account_type': move === INVOICE ? 'asset_receivable' : 'other',
    ...extra,
  });
  const partial = (debit: number, credit: number, exchangeMove?: number): Row => ({
    id: debit * 1000 + credit,
    debit_move_id: [debit, 'debit'],
    credit_move_id: [credit, 'credit'],
    exchange_move_id: exchangeMove ? [exchangeMove, 'EXCH'] : false,
  });

  /** Answers the reads of calculateDaysToPay from in-memory records. */
  const ledger = (lines: Row[], partials: Row[]): OdooClient => {
    const matches = (row: Row, [field, operator, expected]: [string, string, unknown]) => {
      const raw = row[field];
      const value = Array.isArray(raw) ? raw[0] : raw;
      if (operator === '=') return value === expected;
      return (expected as unknown[]).includes(value) === (operator === 'in');
    };
    return {
      searchRead: async (
        model: string,
        domain: unknown[],
        options: { order?: string; limit?: number },
      ) => {
        const leaves = domain.filter((d) => d !== '|') as [string, string, unknown][];
        const rows = (model === 'account.move.line' ? lines : partials).filter((row) =>
          domain[0] === '|'
            ? leaves.some((leaf) => matches(row, leaf))
            : leaves.every((leaf) => matches(row, leaf)),
        );
        if (options.order === 'date desc') {
          rows.sort((x, y) => String(y.date).localeCompare(String(x.date)));
        }
        return options.limit ? rows.slice(0, options.limit) : rows;
      },
    } as unknown as OdooClient;
  };

  it('should ignore a later invoice settled by the same payment', async () => {
    const client = ledger(
      [line(10, INVOICE, '2026-01-01'), line(20, 2, '2026-02-10'), line(30, 3, '2026-01-20')],
      [partial(10, 30), partial(20, 30)],
    );

    expect(await calculateDaysToPay(client, INVOICE)).toEqual({
      invoiceId: INVOICE,
      invoiceDate: '2026-01-01',
      paymentDate: '2026-01-20',
      days: 19,
      reconcileId: 42,
    });
  });

  it('should return a result without a full reconcile', async () => {
    const open = { full_reconcile_id: false };
    const client = ledger(
      [line(10, INVOICE, '2026-01-01', open), line(30, 3, '2026-01-20', open)],
      [partial(10, 30)],
    );

    const result = await calculateDaysToPay(client, INVOICE);
    expect(result).toMatchObject({ paymentDate: '2026-01-20', days: 19, reconcileId: null });
  });

  it('should use the latest of several payments', async () => {
    const client = ledger(
      [line(10, INVOICE, '2026-01-01'), line(30, 3, '2026-01-10'), line(40, 4, '2026-01-20')],
      [partial(10, 30), partial(10, 40)],
    );

    expect((await calculateDaysToPay(client, INVOICE))?.paymentDate).toBe('2026-01-20');
  });

  it('should count a vendor bill from its invoice date', async () => {
    const client = ledger(
      [line(10, INVOICE, '2026-01-05', { invoice_date: '2026-01-01' }), line(30, 3, '2026-01-20')],
      [partial(30, 10)],
    );

    expect(await calculateDaysToPay(client, INVOICE)).toMatchObject({
      invoiceDate: '2026-01-01',
      paymentDate: '2026-01-20',
      days: 19,
    });
  });

  it('should ignore a later exchange-difference entry', async () => {
    const client = ledger(
      [line(10, INVOICE, '2026-01-01'), line(30, 3, '2026-01-20'), line(50, 5, '2026-01-31')],
      [partial(10, 30, 5), partial(10, 50)],
    );

    expect((await calculateDaysToPay(client, INVOICE))?.paymentDate).toBe('2026-01-20');
  });

  it('should wait until every instalment is settled', async () => {
    const lines = (reconciled: boolean) => [
      line(10, INVOICE, '2026-01-01', { full_reconcile_id: false }),
      line(11, INVOICE, '2026-01-01', { reconciled }),
      line(30, 3, '2026-01-10'),
      line(40, 4, '2026-02-03'),
    ];

    expect(await calculateDaysToPay(ledger(lines(false), [partial(10, 30)]), INVOICE)).toBeNull();
    expect(
      await calculateDaysToPay(ledger(lines(true), [partial(10, 30), partial(11, 40)]), INVOICE),
    ).toMatchObject({ paymentDate: '2026-02-03', reconcileId: 42 });
  });

  it('should return null when no entry is matched', async () => {
    expect(
      await calculateDaysToPay(ledger([line(10, INVOICE, '2026-01-01')], []), INVOICE),
    ).toBeNull();
    expect(await calculateDaysToPay(ledger([], []), INVOICE)).toBeNull();
  });

  it('should return 0 days for a payment before the invoice', async () => {
    const client = ledger(
      [line(10, INVOICE, '2026-01-01'), line(30, 3, '2025-12-20')],
      [partial(10, 30)],
    );

    expect(await calculateDaysToPay(client, INVOICE)).toMatchObject({
      paymentDate: '2025-12-20',
      days: 0,
    });
  });
});

// ── getPostedMoveLines (with mock) ──────────────────────────────────

describe('getPostedMoveLines', () => {
  let getPostedMoveLines: typeof import('../src/services/accounting/functions.js').getPostedMoveLines;

  beforeAll(async () => {
    const mod = await import('../src/services/accounting/functions');
    getPostedMoveLines = mod.getPostedMoveLines;
  });

  it('should automatically add parent_state=posted filter', async () => {
    let capturedDomain: unknown[] = [];
    const mockClient = {
      searchRead: async (_model: string, domain: unknown[], _options: Record<string, unknown>) => {
        capturedDomain = domain;
        return [];
      },
    } as unknown as OdooClient;

    await getPostedMoveLines(mockClient, [['date', '>=', '2025-01-01']]);

    expect(capturedDomain).toEqual([
      ['parent_state', '=', 'posted'],
      ['date', '>=', '2025-01-01'],
    ]);
  });

  it('should default limit to 0 (all records)', async () => {
    let capturedOptions: Record<string, unknown> = {};
    const mockClient = {
      searchRead: async (_model: string, _domain: unknown[], options: Record<string, unknown>) => {
        capturedOptions = options;
        return [];
      },
    } as unknown as OdooClient;

    await getPostedMoveLines(mockClient);

    expect(capturedOptions.limit).toBe(0);
  });

  it('should respect explicit limit override', async () => {
    let capturedOptions: Record<string, unknown> = {};
    const mockClient = {
      searchRead: async (_model: string, _domain: unknown[], options: Record<string, unknown>) => {
        capturedOptions = options;
        return [];
      },
    } as unknown as OdooClient;

    await getPostedMoveLines(mockClient, [], { limit: 10 });

    expect(capturedOptions.limit).toBe(10);
  });

  it('should pass through fields and order options', async () => {
    let capturedOptions: Record<string, unknown> = {};
    const mockClient = {
      searchRead: async (_model: string, _domain: unknown[], options: Record<string, unknown>) => {
        capturedOptions = options;
        return [];
      },
    } as unknown as OdooClient;

    await getPostedMoveLines(mockClient, [], {
      fields: ['debit', 'credit'],
      order: 'date asc',
    });

    expect(capturedOptions.fields).toEqual(['debit', 'credit']);
    expect(capturedOptions.order).toBe('date asc');
  });
});

// ── getCashBalance (with mock) ──────────────────────────────────────

describe('getCashBalance', () => {
  let getCashBalance: typeof import('../src/services/accounting/functions.js').getCashBalance;

  beforeAll(async () => {
    const mod = await import('../src/services/accounting/functions');
    getCashBalance = mod.getCashBalance;
  });

  it('should sum balances across all cash account lines', async () => {
    const mockClient = {
      searchRead: async () => [{ balance: 5000 }, { balance: -2000 }, { balance: 1500 }],
    } as unknown as OdooClient;

    const total = await getCashBalance(mockClient, [57, 58], '2025-06-30');
    expect(total).toBe(4500);
  });

  it('should return 0 when no lines exist', async () => {
    const mockClient = {
      searchRead: async () => [],
    } as unknown as OdooClient;

    const total = await getCashBalance(mockClient, [57], '2025-01-01');
    expect(total).toBe(0);
  });

  it('should handle null balance values', async () => {
    const mockClient = {
      searchRead: async () => [{ balance: 1000 }, { balance: null }, { balance: 500 }],
    } as unknown as OdooClient;

    const total = await getCashBalance(mockClient, [57], '2025-06-30');
    expect(total).toBe(1500);
  });
});

// ── AccountingService accessor ──────────────────────────────────────

describe('AccountingService (via client accessor)', () => {
  it('should be accessible via client.accounting', async () => {
    // Minimal mock just to test the accessor exists and is lazy
    const { OdooClient } = await import('../src/client/odoo-client');

    const client = new OdooClient({
      url: 'http://localhost:8069',
      database: 'test',
      username: 'admin',
      password: 'admin',
    });

    expect(client.accounting).toBeDefined();
    // Same instance on repeated access (lazy singleton)
    expect(client.accounting).toBe(client.accounting);
  });
});
