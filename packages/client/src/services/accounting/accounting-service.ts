/**
 * Accounting service — the typed interface exposed via `client.accounting.*`
 *
 * Provides helpers for common accounting operations that require
 * domain knowledge of Odoo's data model:
 * - Cash account discovery from journals
 * - Partner resolution from bank statement counterparts
 * - Reconciliation tracing through transient accounts
 * - Year-end closing entry detection
 * - Days-to-pay calculation
 * - Cash balance from general ledger
 *
 * Access via `client.accounting` — never instantiate directly.
 */

import type { ServiceClient } from '../../client/types';
import type { Domain } from '../../rpc/types';
import {
  calculateDaysToPay as _calculateDaysToPay,
  discoverCashAccounts as _discoverCashAccounts,
  getCashAccountIds as _getCashAccountIds,
  getCashBalance as _getCashBalance,
  getPostedMoveLines as _getPostedMoveLines,
  isClosingEntry as _isClosingEntry,
  isClosingEntryFromLines as _isClosingEntryFromLines,
  resolvePartnerFromMove as _resolvePartnerFromMove,
  traceReconciliation as _traceReconciliation,
  type Many2OneValue,
} from './functions';
import type { CashAccount, DaysToPayResult, ReconciliationTrace, ResolvedPartner } from './types';

export class AccountingService {
  /** @internal */
  constructor(private client: ServiceClient) {}

  /**
   * Discover cash and bank accounts from Odoo journal configuration.
   *
   * Uses journal `type IN ('bank', 'cash')` — more robust than matching
   * by account code prefix.
   *
   * ```typescript
   * const accounts = await client.accounting.discoverCashAccounts();
   * console.log(accounts.map(a => `${a.accountName} (${a.journalName})`));
   * ```
   */
  async discoverCashAccounts(): Promise<CashAccount[]> {
    return _discoverCashAccounts(this.client);
  }

  /**
   * Get just the account IDs for cash/bank accounts.
   *
   * ```typescript
   * const cashIds = await client.accounting.getCashAccountIds();
   * // Use in domains: ['account_id', 'in', cashIds]
   * ```
   */
  async getCashAccountIds(): Promise<number[]> {
    return _getCashAccountIds(this.client);
  }

  /**
   * Trace all journal entry lines sharing a reconciliation group.
   *
   * Follows `full_reconcile_id` to find all lines in a settlement,
   * useful for tracing payments through transient accounts.
   *
   * ```typescript
   * const trace = await client.accounting.traceReconciliation(42);
   * console.log(`${trace.lines.length} lines across ${trace.moveIds.length} moves`);
   * ```
   */
  async traceReconciliation(fullReconcileId: number): Promise<ReconciliationTrace> {
    return _traceReconciliation(this.client, fullReconcileId);
  }

  /**
   * Resolve the partner for a bank/cash journal entry.
   *
   * Handles the common case where bank lines have no partner — the real
   * partner is on the counterpart lines (410, 411, 430, etc.).
   *
   * ```typescript
   * const cashIds = await client.accounting.getCashAccountIds();
   * const partner = await client.accounting.resolvePartnerFromMove(moveId, cashIds);
   * if (partner.isBatchPayment) {
   *   console.log('Batch payment to:', partner.allPartnerIds);
   * }
   * ```
   */
  async resolvePartnerFromMove(moveId: number, cashAccountIds: number[]): Promise<ResolvedPartner> {
    return _resolvePartnerFromMove(this.client, moveId, cashAccountIds);
  }

  /**
   * Check if a journal entry is a year-end closing entry (uses 129x account).
   *
   * ```typescript
   * if (await client.accounting.isClosingEntry(moveId)) {
   *   console.log('Skipping closing entry');
   * }
   * ```
   */
  async isClosingEntry(moveId: number): Promise<boolean> {
    return _isClosingEntry(this.client, moveId);
  }

  /**
   * Check already-loaded lines for closing entry (no RPC call).
   *
   * ```typescript
   * if (client.accounting.isClosingEntryFromLines(lines)) {
   *   continue; // skip this move
   * }
   * ```
   */
  isClosingEntryFromLines(lines: Array<{ account_id?: Many2OneValue }>): boolean {
    return _isClosingEntryFromLines(lines);
  }

  /**
   * Calculate days between invoice date and the date the invoice was settled.
   *
   * Uses the latest date among the entries matched with the invoice's
   * receivable/payable lines. Returns null while any of those lines is not
   * reconciled, or when no entry is matched.
   *
   * ```typescript
   * const result = await client.accounting.calculateDaysToPay(invoiceId);
   * if (result) {
   *   console.log(`Paid in ${result.days} days`);
   * }
   * ```
   */
  async calculateDaysToPay(invoiceId: number): Promise<DaysToPayResult | null> {
    return _calculateDaysToPay(this.client, invoiceId);
  }

  /**
   * Calculate cash balance at a given date from the general ledger.
   *
   * Sums all posted balances on cash/bank accounts through the given date,
   * including opening balances. More accurate than summing period movements.
   *
   * ```typescript
   * const cashIds = await client.accounting.getCashAccountIds();
   * const balance = await client.accounting.getCashBalance(cashIds, '2025-06-30');
   * console.log(`Cash balance: €${balance.toFixed(2)}`);
   * ```
   */
  async getCashBalance(
    cashAccountIds: number[],
    asOfDate: string,
    options?: { companyIds?: number[] },
  ): Promise<number> {
    return _getCashBalance(this.client, cashAccountIds, asOfDate, options);
  }

  /**
   * Query posted journal entry lines with `parent_state='posted'` auto-applied.
   *
   * Prevents the most common accounting query mistake: forgetting to filter
   * out draft/cancelled entries. Also defaults limit to 0 (all records).
   *
   * ```typescript
   * const pnlLines = await client.accounting.getPostedMoveLines(
   *   [['account_id.code', '=like', '7%'], ['date', '>=', '2025-01-01']],
   *   { fields: ['account_id', 'debit', 'credit', 'balance', 'partner_id'] }
   * );
   * ```
   */
  async getPostedMoveLines<T extends Record<string, unknown> = Record<string, unknown>>(
    domain?: Domain,
    options?: {
      fields?: string[];
      offset?: number;
      limit?: number;
      order?: string;
    },
  ): Promise<T[]> {
    return _getPostedMoveLines<T>(this.client, domain, options);
  }
}
