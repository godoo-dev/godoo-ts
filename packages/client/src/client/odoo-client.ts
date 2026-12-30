/** Direct authenticated Odoo client over the shared native SDK implementation. */

import type { OdooServerInfo } from '../rpc/server-info';
import { JsonRpcTransport, type OdooSessionInfo } from '../rpc/transport';
import type { RpcArg } from '../rpc/types';
import type { SafetyContext } from '../safety';
import { OdooAuthError } from '../types/errors';
import { OdooClientCore } from './odoo-client-core';

export interface OdooClientConfig {
  url: string;
  database: string;
  username: string;
  password: string;
  /**
   * Custom fetch used for JSON-RPC requests made by OdooClient.
   * Defaults to `globalThis.fetch`, resolved on each request.
   * OAuthProxyClient and the bearer transport use the global fetch.
   */
  fetch?: typeof fetch;
  /**
   * Opt-in safety context for this client.
   * - undefined: use global default (setDefaultSafetyContext)
   * - null: explicitly disable safety for this client
   * - SafetyContext: custom confirm callback
   */
  safety?: SafetyContext | null;
}

/** Direct transport, authentication and full native SDK services. */
export class OdooClient extends OdooClientCore {
  private config: OdooClientConfig;
  private transport: JsonRpcTransport;
  private authenticated = false;

  constructor(config: OdooClientConfig) {
    super(config.safety);
    this.config = config;
    this.transport = new JsonRpcTransport(config.url, config.database, config.fetch);
  }

  /**
   * Authenticate with Odoo
   *
   * Must be called before making any RPC calls
   *
   * @throws OdooAuthError only when Odoo refuses the login.
   * @throws OdooNetworkError when the connection fails or HTTP is not 2xx.
   * @throws OdooProtocolError when the JSON-RPC envelope is invalid.
   * @throws OdooRpcError when Odoo reports any other error, with its `code` and
   * `data`. A wrong database name and a database outage can both arrive this way.
   */
  async authenticate(): Promise<OdooSessionInfo> {
    const session = await this.transport.authenticate(this.config.username, this.config.password);
    this.authenticated = true;
    return session;
  }

  /** Whether local authentication state is present; does not contact the server. */
  isAuthenticated(): boolean {
    return this.authenticated;
  }

  /** Return the direct RPC session, or null before authentication and after logout. */
  getSession(): OdooSessionInfo | null {
    return this.transport.getSession();
  }

  /**
   * Read `common.version` without authenticating or changing the session.
   * @see atlas:reference/version-detection
   */
  getServerInfo(): Promise<OdooServerInfo> {
    return this.transport.getServerInfo();
  }

  protected override assertReady(): void {
    if (!this.authenticated) {
      throw new OdooAuthError('Client not authenticated. Call authenticate() first.');
    }
  }

  protected override safetyTarget(): string {
    return this.config.url;
  }

  protected override executeRpc<T>(
    model: string,
    method: string,
    args: RpcArg[],
    kwargs: Record<string, unknown>,
  ): Promise<T> {
    return this.transport.call<T>(model, method, args, kwargs);
  }

  /**
   * Logout and close connection
   */
  logout(): void {
    this.transport.logout();
    this.authenticated = false;
  }
}
