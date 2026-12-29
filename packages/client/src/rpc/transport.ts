/**
 * JSON-RPC transport for Odoo
 *
 * Implements the JSON-RPC 2.0 protocol over HTTP for Odoo RPC calls
 * Handles authentication, request/response formatting, and error parsing
 */

import debug from 'debug';
import {
  OdooAccessError,
  OdooAuthError,
  OdooMissingError,
  OdooNetworkError,
  OdooProtocolError,
  OdooRpcError,
  OdooValidationError,
} from '../types/errors';
import { validateRpcResponse } from './response';
import { type OdooServerInfo, parseServerInfo } from './server-info';
import type { JsonRpcRequest, JsonRpcResponse, OdooSessionInfo, RpcArg } from './types';

// Re-export types for convenience
export type { JsonRpcRequest, JsonRpcResponse, OdooSessionInfo };

const log = debug('odoo-client:rpc');

/**
 * JSON-RPC transport client for Odoo
 *
 * Manages HTTP communication with Odoo using JSON-RPC protocol
 */
export class JsonRpcTransport {
  private baseUrl: string;
  private db: string;
  private requestId = 0;
  private sessionInfo: OdooSessionInfo | null = null;
  private password: string = '';

  constructor(
    baseUrl: string,
    db: string,
    private readonly fetchImplementation?: typeof fetch,
  ) {
    // Normalize base URL - remove trailing slash
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.db = db;
  }

  /**
   * Get the RPC endpoint URL
   */
  private getRpcUrl(): string {
    return `${this.baseUrl}/jsonrpc`;
  }

  /**
   * Generate a unique request ID
   */
  private nextRequestId(): number {
    return ++this.requestId;
  }

  /**
   * Get current session info
   */
  getSession(): OdooSessionInfo | null {
    return this.sessionInfo;
  }

  /**
   * Read `common.version` without authenticating or changing the session.
   * @see atlas:reference/version-detection
   */
  async getServerInfo(): Promise<OdooServerInfo> {
    const result = await this.callRpc<unknown>('call', {
      service: 'common',
      method: 'version',
      args: [],
    });
    return parseServerInfo(result);
  }

  /**
   * Authenticate with Odoo using JSON-RPC
   *
   * Calls the common.login RPC method via /jsonrpc endpoint
   * Stores session info (uid, db) for future requests
   *
   * @see https://www.odoo.com/documentation/17.0/developer/howtos/web_services.html#json-rpc-library
   * @see atlas:base/session-authenticate-replies
   */
  async authenticate(username: string, password: string): Promise<OdooSessionInfo> {
    log(`authenticate ${username}@${this.db}`);

    try {
      const startTime = Date.now();
      const uid = await this.callRpc<number>('call', {
        service: 'common',
        method: 'login',
        args: [this.db, username, password],
      });
      const duration = Date.now() - startTime;

      if (!uid || typeof uid !== 'number' || uid === 0) {
        throw new OdooAuthError('Authentication failed - invalid credentials');
      }

      // Store password for subsequent RPC calls
      this.password = password;

      this.sessionInfo = {
        uid,
        session_id: '',
        db: this.db,
      };

      log(`authenticated ${username}@${this.db} uid=${uid} (${duration}ms)`);
      return this.sessionInfo;
    } catch (error) {
      log(
        `auth failed ${username}@${this.db}: ${error instanceof Error ? error.message : String(error)}`,
      );

      if (
        error instanceof OdooAuthError ||
        error instanceof OdooNetworkError ||
        error instanceof OdooProtocolError
      ) {
        throw error;
      }
      throw new OdooAuthError(
        `Failed to authenticate: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Make an RPC call to Odoo
   *
   * Low-level method that sends JSON-RPC requests and parses responses
   */
  async callRpc<T = unknown>(method: string, params: Record<string, unknown>): Promise<T> {
    const request: JsonRpcRequest = {
      jsonrpc: '2.0',
      method,
      params,
      id: this.nextRequestId(),
    };

    try {
      const doFetch = this.fetchImplementation ?? globalThis.fetch;
      const response = await doFetch(this.getRpcUrl(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(request),
      });

      if (!response.ok) {
        throw new OdooNetworkError(
          `HTTP ${response.status}: ${response.statusText}`,
          new Error(`HTTP Error ${response.status}`),
        );
      }

      const data: unknown = await response.json();
      validateRpcResponse<T>(data, request.id);

      // Handle JSON-RPC error response
      if (data.error) {
        throw this.categorizeError(data.error);
      }

      return (data.result ?? null) as T;
    } catch (error) {
      if (error instanceof OdooRpcError || error instanceof OdooNetworkError) {
        throw error;
      }
      throw new OdooNetworkError(
        `RPC call failed: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  /**
   * Categorize an Odoo RPC error into a specific error type.
   *
   * Checks data.exception_type when present, then data.name (Python exception
   * class name). Odoo 18 sends no exception_type, so data.name classifies there.
   *
   * @see atlas:base/rpc-error-data-keys
   * @see https://github.com/odoo/odoo/blob/17.0/odoo/exceptions.py
   */
  private categorizeError(error: {
    code?: number;
    message?: string;
    data?: unknown;
  }): OdooRpcError {
    const errorData =
      typeof error.data === 'object' && error.data !== null && !Array.isArray(error.data)
        ? (error.data as Record<string, unknown>)
        : undefined;
    const rawExceptionType = errorData?.exception_type;
    const rawExceptionName = errorData?.name;
    const rawMessage = errorData?.message;
    const exceptionType = typeof rawExceptionType === 'string' ? rawExceptionType : '';
    const exceptionName = typeof rawExceptionName === 'string' ? rawExceptionName : '';
    const errorMessage =
      (typeof rawMessage === 'string' && rawMessage) || error.message || 'Unknown RPC error';
    const opts = { code: String(error.code), data: errorData };

    // Authentication errors
    if (exceptionType === 'access_denied' || exceptionName.includes('AccessDenied')) {
      return new OdooAuthError(errorMessage);
    }

    // Access/permission errors
    if (exceptionType === 'access_error' || exceptionName.includes('AccessError')) {
      return new OdooAccessError(errorMessage, opts);
    }

    // Validation / business logic errors
    if (
      exceptionType === 'validation_error' ||
      exceptionType === 'user_error' ||
      exceptionName.includes('ValidationError') ||
      exceptionName.includes('UserError')
    ) {
      return new OdooValidationError(errorMessage, opts);
    }

    // Missing record errors
    if (exceptionType === 'missing_error' || exceptionName.includes('MissingError')) {
      return new OdooMissingError(errorMessage, opts);
    }

    // Generic RPC error
    return new OdooRpcError(errorMessage, opts);
  }

  /**
   * Call an Odoo model method via JSON-RPC
   *
   * Uses the object.execute_kw RPC method to call model methods with
   * both positional arguments and keyword arguments (kwargs).
   *
   * @param model - Model name (e.g., 'res.partner')
   * @param method - Method name (e.g., 'search', 'read', 'create')
   * @param args - Positional arguments
   * @param kwargs - Keyword arguments (includes context)
   * @returns Method result
   *
   * @see https://www.odoo.com/documentation/17.0/developer/reference/external_api.html#calling-methods
   */
  async call<T = unknown>(
    model: string,
    method: string,
    args: RpcArg[] = [],
    kwargs: Record<string, unknown> = {},
  ): Promise<T> {
    log(`→ ${model}.${method}()`);

    const startTime = Date.now();
    try {
      const result = await this.callRpc<T>('call', {
        service: 'object',
        method: 'execute_kw',
        args: [this.db, this.sessionInfo?.uid || 0, this.password, model, method, args, kwargs],
      });

      const duration = Date.now() - startTime;
      log(`← ${model}.${method}() [${duration}ms]`);
      return result;
    } catch (error) {
      const duration = Date.now() - startTime;
      log(
        `✗ ${model}.${method}() [${duration}ms]: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }

  /**
   * Logout and clear session
   */
  logout(): void {
    this.sessionInfo = null;
    this.password = '';
  }
}
